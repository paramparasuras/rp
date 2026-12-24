"use strict";

const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const cfgEnv = require("./src/config");
const {
  DB_MODE,
  ensureDbReady,
  getBootstrapNotice,
  queryAll,
  queryOne,
  execute,
  withTransaction,
  CATEGORIES,
  CONCERNS,
  getConfig,
  saveConfig,
  getProducts,
  getOrderByNo,
  restockOrderTx,
  createSession,
  getSessionFromToken,
  deleteSession,
  deleteUserSessions,
  logAudit
} = require("./src/db");
const {
  getStorageMode,
  saveUploadedImage,
  deleteUploadedImage
} = require("./src/storage");
const {
  hashPassword,
  verifyPassword,
  parseCookies,
  buildSessionCookie,
  clearSessionCookie,
  passwordPolicyError,
  normalizeEmail,
  isValidEmail
} = require("./src/auth");
const {
  PAYMENT_PROVIDER,
  verifySignature,
  verifyWebhookSignature,
  createGatewayOrder,
  simulateSandboxPayment
} = require("./src/payments");
const { RateLimiter } = require("./src/rate-limit");

const limiter = new RateLimiter();

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2"
};

function getClientIp(req) {
  return String(req.headers["x-forwarded-for"] || "").split(",")[0].trim()
    || (req.socket && req.socket.remoteAddress)
    || "unknown";
}

function getRequestHost(req) {
  const fwd = String(req.headers["x-forwarded-host"] || "").split(",")[0].trim();
  return fwd || String(req.headers.host || "").trim();
}

function setSecurityHeaders(res, isApi = false) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
  if (isApi) {
    res.setHeader("Cache-Control", "no-store");
  } else {
    const csp = [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "font-src 'self' https://fonts.gstatic.com",
      "img-src 'self' data: https:",
      "connect-src 'self'",
      "frame-ancestors 'none'",
      "base-uri 'self'",
      "form-action 'self'"
    ].join("; ");
    res.setHeader("Content-Security-Policy", csp);
  }
}

function sendJson(res, status, data, extraHeaders = {}) {
  setSecurityHeaders(res, true);
  const body = JSON.stringify(data);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    ...extraHeaders
  });
  res.end(body);
}

function readRawBody(req, maxBytes = cfgEnv.MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    if (req.readableEnded && req.body !== undefined) {
      const raw = typeof req.body === "string"
        ? req.body
        : Buffer.isBuffer(req.body)
          ? req.body.toString("utf8")
          : JSON.stringify(req.body);
      if (Buffer.byteLength(raw) > maxBytes) {
        return reject(Object.assign(new Error("Payload too large."), { status: 413 }));
      }
      return resolve(raw);
    }
    let total = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(Object.assign(new Error("Payload too large."), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

async function readJsonBody(req, maxBytes = cfgEnv.MAX_BODY_BYTES) {
  const raw = await readRawBody(req, maxBytes);
  if (!raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("Expected JSON object.");
    }
    return parsed;
  } catch {
    throw Object.assign(new Error("Invalid JSON body."), { status: 400 });
  }
}

async function getAuthSession(req) {
  const cookies = parseCookies(req);
  const token = cookies[cfgEnv.COOKIE_NAME];
  if (!token) return null;
  return getSessionFromToken(token);
}

function checkSameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    const originHost = new URL(origin).host;
    const reqHost = getRequestHost(req);
    return originHost === reqHost;
  } catch {
    return false;
  }
}

function requireCsrf(req, session) {
  if (!checkSameOrigin(req)) return false;
  if (!session) return true;
  const headerToken = String(req.headers["x-csrf-token"] || "");
  if (!headerToken || headerToken.length !== session.csrfToken.length) return false;
  return crypto.timingSafeEqual(Buffer.from(headerToken), Buffer.from(session.csrfToken));
}

async function validateCouponServer(code, subtotal, runner = null) {
  const clean = String(code || "").trim().toUpperCase();
  if (!clean) return { coupon: null, discount: 0 };
  const sql = "SELECT code, type, value, min_subtotal, label FROM coupons WHERE code = ? AND is_active = 1";
  const row = runner ? await runner.queryOne(sql, [clean]) : await queryOne(sql, [clean]);
  if (!row) {
    return { error: "Invalid coupon code. Try KHAPLI12, FIRST200, HARVEST10, or MEMBER18." };
  }
  const minSubtotal = Number(row.min_subtotal);
  const value = Number(row.value);
  if (subtotal < minSubtotal) {
    return { error: `Code ${row.code} requires a minimum subtotal of ₹${minSubtotal.toLocaleString("en-IN")}.` };
  }
  const discount = row.type === "pct"
    ? Math.round((subtotal * value) / 100)
    : Math.min(value, subtotal);
  return {
    coupon: { code: row.code, type: row.type, value, minSubtotal, label: row.label },
    discount
  };
}

// Batched order loader (avoids N+1 round-trips over remote Supabase connections)
async function hydrateOrders(orderRows) {
  if (!orderRows.length) return [];
  const ids = orderRows.map((o) => Number(o.id));
  const placeholders = ids.map(() => "?").join(",");
  const allItems = await queryAll(
    `SELECT * FROM order_items WHERE order_id IN (${placeholders}) ORDER BY id ASC`,
    ids
  );
  const allPayments = await queryAll(
    `SELECT id, order_id, provider, gateway_order_id, gateway_payment_id, method, method_detail,
            amount, currency, status, signature_verified, created_at, updated_at
     FROM payments WHERE order_id IN (${placeholders}) ORDER BY id DESC`,
    ids
  );

  const itemsByOrder = new Map();
  for (const i of allItems) {
    const oid = Number(i.order_id);
    if (!itemsByOrder.has(oid)) itemsByOrder.set(oid, []);
    itemsByOrder.get(oid).push({
      product_id: Number(i.product_id),
      variant_id: Number(i.variant_id),
      name: i.product_name,
      variant_label: i.variant_label,
      price: Number(i.price),
      qty: Number(i.qty),
      shipping_fee: Number(i.shipping_fee || 0),
      package_email: i.package_email || "",
      delivery_estimate: i.delivery_estimate || ""
    });
  }

  const paysByOrder = new Map();
  for (const py of allPayments) {
    const oid = Number(py.order_id);
    if (!paysByOrder.has(oid)) paysByOrder.set(oid, []);
    paysByOrder.get(oid).push({
      id: Number(py.id),
      provider: py.provider,
      gateway_order_id: py.gateway_order_id,
      gateway_payment_id: py.gateway_payment_id,
      method: py.method,
      method_detail: py.method_detail,
      amount: Number(py.amount),
      currency: py.currency,
      status: py.status,
      signature_verified: py.signature_verified,
      created_at: py.created_at,
      updated_at: py.updated_at
    });
  }

  return orderRows.map((o) => {
    const oid = Number(o.id);
    return {
      id: oid,
      order_no: o.order_no,
      user_id: Number(o.user_id),
      customer_name: o.customer_name,
      phone: o.phone,
      address: o.address,
      city: o.city,
      state: o.state,
      pincode: o.pincode,
      status: o.status,
      payment_method: o.payment_method,
      payment_status: o.payment_status,
      subtotal: Number(o.subtotal),
      discount: Number(o.discount),
      coupon: o.coupon_code,
      shipping: Number(o.shipping),
      tax: Number(o.tax),
      taxRate: Number(o.tax_rate),
      total: Number(o.total),
      eta: o.eta,
      restocked: Boolean(o.restocked),
      created_at: o.created_at,
      updated_at: o.updated_at,
      items: itemsByOrder.get(oid) || [],
      payments: paysByOrder.get(oid) || []
    };
  });
}

function isValidHex(c) {
  return typeof c === "string" && /^#[0-9a-fA-F]{6}$/.test(c.trim());
}

function sanitizeText(val, maxLen = 200) {
  return String(val == null ? "" : val).trim().slice(0, maxLen);
}

function makeOrderNo() {
  return "SP-" + crypto.randomBytes(3).toString("hex").toUpperCase();
}

function slugify(str) {
  return String(str || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
}

function serveStatic(req, res, pathname) {
  let reqPath = pathname === "/" ? "/index.html" : pathname;
  try {
    reqPath = decodeURIComponent(reqPath);
  } catch {
    res.writeHead(400);
    return res.end("Bad Request");
  }
  if (reqPath.includes("\0")) {
    res.writeHead(400);
    return res.end("Bad Request");
  }

  // Serve locally uploaded product images (local dev only)
  if (reqPath.startsWith("/uploads/")) {
    const fileName = path.basename(reqPath);
    const upPath = path.resolve(cfgEnv.UPLOADS_DIR, fileName);
    if (!upPath.startsWith(cfgEnv.UPLOADS_DIR + path.sep) || !fs.existsSync(upPath)) {
      res.writeHead(404);
      return res.end("Not Found");
    }
    const ext = path.extname(upPath).toLowerCase();
    const contentType = MIME[ext] || "application/octet-stream";
    setSecurityHeaders(res, false);
    const content = fs.readFileSync(upPath);
    res.writeHead(200, {
      "Content-Type": contentType,
      "Content-Length": content.length,
      "Cache-Control": "public, max-age=3600"
    });
    return res.end(content);
  }

  const resolved = path.resolve(cfgEnv.PUBLIC_DIR, "." + reqPath);
  if (!resolved.startsWith(cfgEnv.PUBLIC_DIR + path.sep) && resolved !== cfgEnv.PUBLIC_DIR) {
    res.writeHead(403);
    return res.end("Forbidden");
  }

  let filePath = resolved;
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    if (!path.extname(reqPath)) {
      filePath = path.join(cfgEnv.PUBLIC_DIR, "index.html");
    } else {
      res.writeHead(404);
      return res.end("Not Found");
    }
  }

  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME[ext] || "application/octet-stream";
  setSecurityHeaders(res, false);
  const cacheControl = [".html", ".js", ".css"].includes(ext) ? "no-store" : "public, max-age=3600";
  const content = fs.readFileSync(filePath);
  res.writeHead(200, {
    "Content-Type": contentType,
    "Content-Length": content.length,
    "Cache-Control": cacheControl
  });
  res.end(content);
}

async function handleApi(req, res, url) {
  const method = req.method.toUpperCase();
  const p = url.pathname;
  const ip = getClientIp(req);

  if (method === "GET" && p === "/api/health") {
    return sendJson(res, 200, {
      ok: true,
      status: "healthy",
      database: DB_MODE === "postgres" ? "supabase-postgres" : "sqlite",
      storage: getStorageMode()
    });
  }

  const session = await getAuthSession(req);
  const isMutating = ["POST", "PUT", "PATCH", "DELETE"].includes(method);
  const isWebhook = p === "/api/payments/webhook";

  if (isMutating && !isWebhook && session && !requireCsrf(req, session)) {
    return sendJson(res, 403, { error: "Security token mismatch. Please refresh the page and try again." });
  }
  if (isMutating && !isWebhook && !checkSameOrigin(req)) {
    return sendJson(res, 403, { error: "Cross-origin request rejected." });
  }

  // ---------- Public Bootstrap ----------
  if (method === "GET" && p === "/api/bootstrap") {
    const [cfg, products, reviews, coupons] = await Promise.all([
      getConfig(),
      getProducts(),
      queryAll("SELECT id, product_slug AS slug, name, city, rating, body, verified_purchase, created_at FROM reviews ORDER BY id DESC LIMIT 120"),
      queryAll('SELECT code, type, value, min_subtotal AS "minSubtotal", label FROM coupons WHERE is_active = 1')
    ]);
    const prodMap = new Map(products.map((pr) => [pr.slug, pr.name]));
    return sendJson(res, 200, {
      cfg,
      categories: CATEGORIES,
      concerns: CONCERNS,
      coupons: coupons.map((c) => ({
        ...c,
        value: Number(c.value),
        minSubtotal: Number(c.minSubtotal)
      })),
      products,
      reviews: reviews.map((r) => ({ ...r, id: Number(r.id), rating: Number(r.rating), product: prodMap.get(r.slug) || r.slug })),
      paymentProvider: PAYMENT_PROVIDER,
      user: session ? session.user : null,
      csrfToken: session ? session.csrfToken : null
    });
  }

  // ---------- Auth (Unified Normal User & Admin Login) ----------
  if (method === "POST" && p === "/api/auth/register") {
    const rl = limiter.check(`reg:${ip}`, 10, 15 * 60 * 1000);
    if (!rl.allowed) {
      return sendJson(res, 429, { error: `Too many signup attempts. Try again in ${rl.retryAfterSec}s.` });
    }
    const body = await readJsonBody(req);
    const name = sanitizeText(body.name, 80);
    const email = normalizeEmail(body.email);
    const password = String(body.password || "");
    const city = sanitizeText(body.city, 60);
    const phone = sanitizeText(body.phone, 20);

    if (name.length < 2) return sendJson(res, 400, { error: "Please enter your full name." });
    if (!isValidEmail(email)) return sendJson(res, 400, { error: "Please enter a valid email address." });
    const pwErr = passwordPolicyError(password);
    if (pwErr) return sendJson(res, 400, { error: pwErr });

    const exists = await queryOne("SELECT id FROM users WHERE email = ?", [email]);
    if (exists) {
      return sendJson(res, 409, { error: "An account with this email already exists. Please sign in." });
    }

    // Security: Always assign 'user' role — never trust client-supplied role!
    const now = new Date().toISOString();
    const result = await execute(
      `INSERT INTO users (name, email, password_hash, role, city, phone, created_at, last_login_at)
       VALUES (?, ?, ?, 'user', ?, ?, ?, ?)`,
      [name, email, hashPassword(password), city, phone, now, now],
      { returningId: true }
    );

    const userId = Number(result.lastInsertRowid);
    const user = { id: userId, name, email, role: "user", city, phone, created_at: now };
    const sess = await createSession(userId, { userAgent: req.headers["user-agent"] || "", ip });
    await logAudit(user, "auth.register", email, "New customer account registered", ip);

    return sendJson(res, 201, { user, csrfToken: sess.csrfToken }, {
      "Set-Cookie": buildSessionCookie(sess.token, req)
    });
  }

  if (method === "POST" && p === "/api/auth/login") {
    const body = await readJsonBody(req);
    const email = normalizeEmail(body.email);
    const password = String(body.password || "");

    const rlIp = limiter.check(`login-ip:${ip}`, 20, 15 * 60 * 1000);
    const rlEmail = limiter.check(`login-em:${email}`, 8, 15 * 60 * 1000);
    if (!rlIp.allowed || !rlEmail.allowed) {
      const wait = Math.max(rlIp.retryAfterSec, rlEmail.retryAfterSec);
      return sendJson(res, 429, { error: `Too many failed login attempts. Please wait ${wait}s.` });
    }

    if (!isValidEmail(email) || !password) {
      return sendJson(res, 400, { error: "Enter a valid email address and password." });
    }

    const row = await queryOne("SELECT * FROM users WHERE email = ?", [email]);
    const dummyHash = "scrypt$00000000000000000000000000000000$" + "00".repeat(64);
    const ok = verifyPassword(password, row ? row.password_hash : dummyHash);
    if (!row || !ok) {
      await logAudit(null, "auth.login_failed", email, "Invalid credentials", ip);
      return sendJson(res, 401, { error: "Incorrect email or password." });
    }

    limiter.reset(`login-em:${email}`);
    const now = new Date().toISOString();
    await execute("UPDATE users SET last_login_at = ? WHERE id = ?", [now, row.id]);

    if (session) await deleteSession(session.tokenHash);
    const sess = await createSession(Number(row.id), { userAgent: req.headers["user-agent"] || "", ip });
    const user = {
      id: Number(row.id),
      name: row.name,
      email: row.email,
      role: row.role,
      city: row.city,
      phone: row.phone,
      created_at: row.created_at
    };
    await logAudit(user, "auth.login", email, `Signed in (${row.role})`, ip);

    return sendJson(res, 200, { user, csrfToken: sess.csrfToken }, {
      "Set-Cookie": buildSessionCookie(sess.token, req)
    });
  }

  if (method === "POST" && p === "/api/auth/logout") {
    if (session) {
      await logAudit(session.user, "auth.logout", session.user.email, "Signed out", ip);
      await deleteSession(session.tokenHash);
    }
    return sendJson(res, 200, { ok: true }, {
      "Set-Cookie": clearSessionCookie(req)
    });
  }

  if (method === "GET" && p === "/api/auth/me") {
    return sendJson(res, 200, {
      user: session ? session.user : null,
      csrfToken: session ? session.csrfToken : null
    });
  }

  if (method === "PATCH" && p === "/api/auth/profile") {
    if (!session) return sendJson(res, 401, { error: "Please sign in first." });
    const body = await readJsonBody(req);
    const name = sanitizeText(body.name, 80);
    const city = sanitizeText(body.city, 60);
    const phone = sanitizeText(body.phone, 20);
    if (name.length < 2) return sendJson(res, 400, { error: "Name must be at least 2 characters." });
    await execute("UPDATE users SET name = ?, city = ?, phone = ? WHERE id = ?", [
      name, city, phone, session.user.id
    ]);
    const updated = { ...session.user, name, city, phone };
    return sendJson(res, 200, { user: updated });
  }

  if (method === "POST" && p === "/api/auth/change-password") {
    if (!session) return sendJson(res, 401, { error: "Please sign in first." });
    const rl = limiter.check(`cpw:${session.user.id}`, 6, 15 * 60 * 1000);
    if (!rl.allowed) return sendJson(res, 429, { error: "Too many attempts. Please wait." });
    const body = await readJsonBody(req);
    const currentPassword = String(body.currentPassword || "");
    const newPassword = String(body.newPassword || "");
    const row = await queryOne("SELECT password_hash FROM users WHERE id = ?", [session.user.id]);
    if (!row || !verifyPassword(currentPassword, row.password_hash)) {
      return sendJson(res, 400, { error: "Current password is incorrect." });
    }
    const pwErr = passwordPolicyError(newPassword);
    if (pwErr) return sendJson(res, 400, { error: pwErr });
    await execute("UPDATE users SET password_hash = ? WHERE id = ?", [hashPassword(newPassword), session.user.id]);
    await deleteUserSessions(session.user.id);
    const fresh = await createSession(session.user.id, { userAgent: req.headers["user-agent"] || "", ip });
    await logAudit(session.user, "auth.password_changed", session.user.email, "Password updated", ip);
    return sendJson(res, 200, { ok: true, csrfToken: fresh.csrfToken }, {
      "Set-Cookie": buildSessionCookie(fresh.token, req)
    });
  }

  // ---------- Coupons ----------
  if (method === "POST" && p === "/api/coupons/validate") {
    const body = await readJsonBody(req);
    const items = Array.isArray(body.items) ? body.items : [];
    let subtotal = 0;
    for (const it of items) {
      const vid = Number(it.variantId);
      const qty = Math.max(0, Math.min(20, Math.floor(Number(it.qty) || 0)));
      if (!Number.isInteger(vid) || vid <= 0 || qty <= 0) continue;
      const v = await queryOne("SELECT price FROM product_variants WHERE id = ?", [vid]);
      if (v) subtotal += Number(v.price) * qty;
    }
    const out = await validateCouponServer(body.code, subtotal);
    if (out.error) return sendJson(res, 400, { error: out.error });
    return sendJson(res, 200, { coupon: out.coupon, discount: out.discount, subtotal });
  }

  // ---------- Reviews ----------
  if (method === "POST" && p === "/api/reviews") {
    if (!session) return sendJson(res, 401, { error: "Please sign in to post a review." });
    const rl = limiter.check(`rev:${session.user.id}`, 10, 10 * 60 * 1000);
    if (!rl.allowed) return sendJson(res, 429, { error: "Too many reviews submitted. Please wait." });
    const body = await readJsonBody(req);
    const slug = sanitizeText(body.slug, 80);
    const rating = Math.round(Number(body.rating));
    const text = sanitizeText(body.body, 1000);
    const city = sanitizeText(body.city || session.user.city, 40);
    const product = await queryOne("SELECT id, name FROM products WHERE slug = ? AND is_active = 1", [slug]);
    if (!product) return sendJson(res, 404, { error: "Product not found." });
    if (!(rating >= 1 && rating <= 5)) return sendJson(res, 400, { error: "Pick a rating from 1 to 5 stars." });
    if (text.length < 10) return sendJson(res, 400, { error: "Write at least 10 characters in your review." });

    const bought = await queryOne(
      `SELECT 1 AS ok FROM orders o
       JOIN order_items oi ON oi.order_id = o.id
       WHERE o.user_id = ? AND oi.product_id = ? AND o.status != 'cancelled'
       LIMIT 1`,
      [session.user.id, product.id]
    );

    const now = new Date().toISOString();
    const resIns = await execute(
      `INSERT INTO reviews (product_slug, user_id, name, city, rating, body, verified_purchase, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [slug, session.user.id, session.user.name, city, rating, text, bought ? 1 : 0, now],
      { returningId: true }
    );

    return sendJson(res, 201, {
      review: {
        id: Number(resIns.lastInsertRowid),
        slug,
        product: product.name,
        name: session.user.name,
        city,
        rating,
        body: text,
        verified_purchase: bought ? 1 : 0,
        created_at: now
      }
    });
  }

  // ---------- Orders & Payment Gateway ----------
  if (method === "GET" && p === "/api/orders") {
    if (!session) return sendJson(res, 401, { error: "Please sign in to view your orders." });
    const rows = await queryAll("SELECT * FROM orders WHERE user_id = ? ORDER BY id DESC", [session.user.id]);
    const orders = await hydrateOrders(rows);
    return sendJson(res, 200, { orders });
  }

  const orderMatch = /^\/api\/orders\/([A-Za-z0-9-]+)$/.exec(p);
  if (method === "GET" && orderMatch) {
    if (!session) return sendJson(res, 401, { error: "Please sign in to view this order." });
    const order = await getOrderByNo(orderMatch[1]);
    if (!order) return sendJson(res, 404, { error: "Order not found." });
    if (order.user_id !== session.user.id && session.user.role !== "admin") {
      return sendJson(res, 403, { error: "You do not have permission to view this order." });
    }
    return sendJson(res, 200, { order });
  }

  if (method === "POST" && p === "/api/orders") {
    if (!session) return sendJson(res, 401, { error: "Please sign in to complete your order." });
    const rl = limiter.check(`ord:${session.user.id}`, 12, 10 * 60 * 1000);
    if (!rl.allowed) return sendJson(res, 429, { error: "Too many checkout requests. Please wait." });

    const body = await readJsonBody(req);
    const customer = body.customer || {};
    const items = Array.isArray(body.items) ? body.items : [];
    const paymentMethod = body.paymentMethod === "cod" ? "cod" : "online";
    const idempotencyKey = sanitizeText(body.idempotencyKey, 80) || null;

    if (idempotencyKey) {
      const dup = await queryOne("SELECT order_no, user_id FROM orders WHERE idempotency_key = ?", [idempotencyKey]);
      if (dup && Number(dup.user_id) === session.user.id) {
        const existingOrder = await getOrderByNo(dup.order_no);
        const existingPay = existingOrder.payments[0] || null;
        return sendJson(res, 200, { order: existingOrder, payment: existingPay, reused: true });
      }
    }

    const name = sanitizeText(customer.name, 80);
    const phone = sanitizeText(customer.phone, 20);
    const address = sanitizeText(customer.address, 240);
    const city = sanitizeText(customer.city, 60);
    const stateName = sanitizeText(customer.state, 60) || "Maharashtra";
    const pincode = sanitizeText(customer.pincode, 10);

    const fields = {};
    if (name.length < 2) fields.name = "Please enter your full name.";
    if (!/^[6-9]\d{9}$/.test(phone.replace(/\D/g, ""))) fields.phone = "Enter a valid 10-digit mobile number.";
    if (address.length < 5) fields.address = "Enter your full delivery address.";
    if (city.length < 2) fields.city = "Please enter your city.";
    if (!/^\d{6}$/.test(pincode)) fields.pincode = "Enter a 6-digit PIN code.";
    if (Object.keys(fields).length) {
      return sendJson(res, 400, { error: "Please check the highlighted delivery fields.", fields });
    }
    if (!items.length || items.length > 40) {
      return sendJson(res, 400, { error: "Your basket is empty." });
    }

    const cfg = await getConfig();
    const now = new Date().toISOString();
    const orderNo = makeOrderNo();

    try {
      await withTransaction(async (tx) => {
        const picked = [];
        let subtotal = 0;

        for (const line of items) {
          const variantId = Number(line.variantId);
          const qty = Math.floor(Number(line.qty));
          if (!Number.isInteger(variantId) || variantId <= 0 || !Number.isInteger(qty) || qty < 1 || qty > 20) {
            throw Object.assign(new Error("Invalid basket item quantity."), { status: 400 });
          }
          const row = await tx.queryOne(
            `SELECT pv.id AS variant_id, pv.label, pv.price, pv.stock,
                    p.id AS product_id, p.name, p.is_active,
                    p.shipping_fee, p.free_shipping_above, p.delivery_estimate, p.package_email
             FROM product_variants pv
             JOIN products p ON p.id = pv.product_id
             WHERE pv.id = ?`,
            [variantId]
          );
          if (!row || !row.is_active) {
            throw Object.assign(new Error("One of the products is no longer available."), { status: 400 });
          }
          const price = Number(row.price);
          const stock = Number(row.stock);
          if (qty > stock) {
            throw Object.assign(new Error(`${row.name} (${row.label}) has only ${stock} left in stock.`), { status: 409 });
          }
          subtotal += price * qty;
          picked.push({ ...row, variant_id: Number(row.variant_id), product_id: Number(row.product_id), price, qty });
        }

        const cp = await validateCouponServer(body.couponCode, subtotal, tx);
        if (cp.error) {
          throw Object.assign(new Error(cp.error), { status: 400 });
        }

        const byProductSubtotal = new Map();
        for (const k of picked) {
          byProductSubtotal.set(k.product_id, (byProductSubtotal.get(k.product_id) || 0) + k.price * k.qty);
        }
        const chargedProductShipping = new Set();
        let shipping = 0;
        for (const k of picked) {
          const baseFee = Math.max(0, Number(k.shipping_fee ?? 0));
          const freeAboveProd = Math.max(0, Number(k.free_shipping_above ?? 0));
          const prodSub = byProductSubtotal.get(k.product_id) || 0;
          const qualifiesFree = baseFee === 0 || (freeAboveProd > 0 && prodSub >= freeAboveProd);
          if (!chargedProductShipping.has(k.product_id)) {
            k.computedShipping = qualifiesFree ? 0 : baseFee;
            shipping += k.computedShipping;
            chargedProductShipping.add(k.product_id);
          } else {
            k.computedShipping = 0;
          }
        }

        const taxRate = Math.max(0, Math.min(28, Number(cfg.shop.taxRate || 5)));
        const afterDiscount = Math.max(0, subtotal - cp.discount);
        const tax = Math.round((afterDiscount * taxRate) / (100 + taxRate));
        const total = afterDiscount + shipping;
        const deliveryLabels = picked.map((k) => k.delivery_estimate).filter(Boolean);
        const eta = deliveryLabels.length ? deliveryLabels[0] : new Date(Date.now() + 4 * 86400000).toDateString();

        const status = paymentMethod === "cod" ? "pending" : "awaiting_payment";
        const paymentStatus = paymentMethod === "cod" ? "cod_pending" : "pending";

        const insOrd = await tx.execute(
          `INSERT INTO orders (
            order_no, user_id, idempotency_key, customer_name, phone, address, city, state, pincode,
            status, payment_method, payment_status, subtotal, discount, coupon_code, shipping, tax, tax_rate, total, eta, restocked, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
          [
            orderNo, session.user.id, idempotencyKey, name, phone, address, city, stateName, pincode,
            status, paymentMethod, paymentStatus, subtotal, cp.discount, cp.coupon ? cp.coupon.code : null,
            shipping, tax, taxRate, total, eta, now, now
          ],
          { returningId: true }
        );
        const orderId = Number(insOrd.lastInsertRowid);

        for (const k of picked) {
          const dec = await tx.execute(
            "UPDATE product_variants SET stock = stock - ? WHERE id = ? AND stock >= ?",
            [k.qty, k.variant_id, k.qty]
          );
          if (dec.changes === 0) {
            throw Object.assign(new Error(`Insufficient stock for ${k.name}.`), { status: 409 });
          }
          await tx.execute(
            `INSERT INTO order_items (order_id, product_id, variant_id, product_name, variant_label, price, qty, shipping_fee, package_email, delivery_estimate)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              orderId, k.product_id, k.variant_id, k.name, k.label, k.price, k.qty,
              k.computedShipping, k.package_email || "", k.delivery_estimate || ""
            ]
          );
        }
      });
    } catch (err) {
      return sendJson(res, err.status || 500, { error: err.status ? err.message : "Unable to create order." });
    }

    const createdOrder = await getOrderByNo(orderNo);
    if (paymentMethod === "cod") {
      await logAudit(session.user, "order.cod_created", orderNo, `Total ₹${createdOrder.total}`, ip);
      return sendJson(res, 201, { order: createdOrder, payment: null });
    }

    try {
      const gw = await createGatewayOrder({ orderNo, amountInr: createdOrder.total });
      await execute(
        `INSERT INTO payments (order_id, order_no, user_id, provider, gateway_order_id, amount, currency, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 'INR', 'created', ?, ?)`,
        [createdOrder.id, orderNo, session.user.id, gw.provider, gw.gatewayOrderId, createdOrder.total, now, now]
      );
      return sendJson(res, 201, { order: await getOrderByNo(orderNo), payment: gw });
    } catch (err) {
      return sendJson(res, 502, { error: err.message || "Payment gateway initialization failed." });
    }
  }

  // Sandbox Payment Authorization
  if (method === "POST" && p === "/api/payments/sandbox/authorize") {
    if (!session) return sendJson(res, 401, { error: "Please sign in first." });
    const rl = limiter.check(`pay:${session.user.id}`, 20, 10 * 60 * 1000);
    if (!rl.allowed) return sendJson(res, 429, { error: "Too many payment attempts." });

    const body = await readJsonBody(req);
    const gatewayOrderId = sanitizeText(body.gatewayOrderId, 80);
    const payRow = await queryOne("SELECT * FROM payments WHERE gateway_order_id = ?", [gatewayOrderId]);
    if (!payRow || Number(payRow.user_id) !== session.user.id) {
      return sendJson(res, 404, { error: "Payment session not found." });
    }
    if (payRow.provider !== "sandbox") {
      return sendJson(res, 400, { error: "Sandbox endpoint disabled when live Razorpay is active." });
    }
    if (payRow.status === "paid") {
      return sendJson(res, 409, { error: "This order has already been paid." });
    }

    const sim = simulateSandboxPayment({
      gatewayOrderId,
      method: sanitizeText(body.method, 30),
      details: body.details || {},
      outcome: body.outcome === "decline" ? "decline" : "success"
    });
    if (sim.error) {
      if (sim.declined) {
        const now = new Date().toISOString();
        await execute(
          "UPDATE payments SET status = 'failed', method = ?, method_detail = ?, updated_at = ? WHERE id = ?",
          [sim.method, sim.methodDetail, now, payRow.id]
        );
        await execute(
          "UPDATE orders SET payment_status = 'failed', updated_at = ? WHERE id = ?",
          [now, payRow.order_id]
        );
      }
      return sendJson(res, 400, { error: sim.error, declined: Boolean(sim.declined) });
    }

    return sendJson(res, 200, {
      gatewayOrderId,
      gatewayPaymentId: sim.paymentId,
      signature: sim.signature,
      method: sim.method,
      methodDetail: sim.methodDetail
    });
  }

  // Payment Signature Verification (works for BOTH sandbox & live Razorpay!)
  if (method === "POST" && p === "/api/payments/verify") {
    if (!session) return sendJson(res, 401, { error: "Please sign in first." });
    const body = await readJsonBody(req);
    const gatewayOrderId = sanitizeText(body.gatewayOrderId, 80);
    const gatewayPaymentId = sanitizeText(body.gatewayPaymentId, 80);
    const signature = sanitizeText(body.signature, 160);
    const methodLabel = sanitizeText(body.method, 30) || "online";
    const methodDetail = sanitizeText(body.methodDetail, 80);

    const payRow = await queryOne("SELECT * FROM payments WHERE gateway_order_id = ?", [gatewayOrderId]);
    if (!payRow || (Number(payRow.user_id) !== session.user.id && session.user.role !== "admin")) {
      return sendJson(res, 404, { error: "Payment record not found." });
    }
    if (payRow.status === "paid") {
      return sendJson(res, 200, { order: await getOrderByNo(payRow.order_no), alreadyPaid: true });
    }

    const valid = verifySignature(gatewayOrderId, gatewayPaymentId, signature);
    if (!valid) {
      await logAudit(session.user, "payment.signature_invalid", payRow.order_no, `Gateway order ${gatewayOrderId}`, ip);
      return sendJson(res, 400, { error: "Payment signature verification failed." });
    }

    const now = new Date().toISOString();
    await withTransaction(async (tx) => {
      await tx.execute(
        `UPDATE payments
         SET gateway_payment_id = ?, method = ?, method_detail = ?, status = 'paid', signature_verified = 1, updated_at = ?
         WHERE id = ?`,
        [gatewayPaymentId, methodLabel, methodDetail, now, payRow.id]
      );
      await tx.execute(
        `UPDATE orders
         SET status = 'pending', payment_status = 'paid', updated_at = ?
         WHERE id = ?`,
        [now, payRow.order_id]
      );
    });

    await logAudit(session.user, "payment.verified", payRow.order_no, `${methodLabel} ${methodDetail} · ₹${payRow.amount}`, ip);
    return sendJson(res, 200, { order: await getOrderByNo(payRow.order_no) });
  }

  // Cancel awaiting-payment order and restore stock
  if (method === "POST" && p === "/api/payments/cancel") {
    if (!session) return sendJson(res, 401, { error: "Please sign in first." });
    const body = await readJsonBody(req);
    const orderNo = sanitizeText(body.orderNo, 40);
    const row = await queryOne("SELECT * FROM orders WHERE order_no = ?", [orderNo]);
    if (!row || Number(row.user_id) !== session.user.id) {
      return sendJson(res, 404, { error: "Order not found." });
    }
    if (row.payment_status === "paid") {
      return sendJson(res, 409, { error: "Cannot cancel an already-paid order here." });
    }
    if (row.status === "cancelled") {
      return sendJson(res, 200, { order: await getOrderByNo(orderNo) });
    }
    const now = new Date().toISOString();
    await withTransaction(async (tx) => {
      await restockOrderTx(tx, row);
      await tx.execute("UPDATE orders SET status = 'cancelled', payment_status = 'failed', updated_at = ? WHERE id = ?", [now, row.id]);
      await tx.execute("UPDATE payments SET status = 'failed', updated_at = ? WHERE order_id = ? AND status = 'created'", [now, row.id]);
    });
    return sendJson(res, 200, { order: await getOrderByNo(orderNo) });
  }

  // Retry payment on an awaiting/failed order
  const retryMatch = /^\/api\/orders\/([A-Za-z0-9-]+)\/retry-payment$/.exec(p);
  if (method === "POST" && retryMatch) {
    if (!session) return sendJson(res, 401, { error: "Please sign in first." });
    const order = await getOrderByNo(retryMatch[1]);
    if (!order || order.user_id !== session.user.id) {
      return sendJson(res, 404, { error: "Order not found." });
    }
    if (order.payment_status === "paid") {
      return sendJson(res, 409, { error: "Order is already paid." });
    }
    if (order.status === "cancelled") {
      return sendJson(res, 409, { error: "Cancelled orders cannot be retried." });
    }
    const gw = await createGatewayOrder({ orderNo: order.order_no, amountInr: order.total });
    const now = new Date().toISOString();
    await execute(
      `INSERT INTO payments (order_id, order_no, user_id, provider, gateway_order_id, amount, currency, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'INR', 'created', ?, ?)`,
      [order.id, order.order_no, session.user.id, gw.provider, gw.gatewayOrderId, order.total, now, now]
    );
    return sendJson(res, 200, { order, payment: gw });
  }

  // Signature-verified payment webhook (production Razorpay ready)
  if (method === "POST" && p === "/api/payments/webhook") {
    const raw = await readRawBody(req);
    const sig = String(req.headers["x-razorpay-signature"] || req.headers["x-webhook-signature"] || "");
    if (!verifyWebhookSignature(raw, sig)) {
      return sendJson(res, 400, { error: "Invalid webhook signature." });
    }
    return sendJson(res, 200, { ok: true });
  }

  // ---------- Admin-Only RBAC Endpoints ----------
  if (p.startsWith("/api/admin/")) {
    if (!session) {
      return sendJson(res, 401, { error: "Authentication required. Please sign in." });
    }
    if (session.user.role !== "admin") {
      await logAudit(session.user, "admin.unauthorized_attempt", p, "Non-admin user blocked", ip);
      return sendJson(res, 403, { error: "Admin privileges required." });
    }

    if (method === "GET" && p === "/api/admin/overview") {
      const [orderRows, usersRow, reviewsRow, products] = await Promise.all([
        queryAll("SELECT * FROM orders ORDER BY id DESC"),
        queryOne("SELECT COUNT(*) AS n FROM users"),
        queryOne("SELECT COUNT(*) AS n FROM reviews"),
        getProducts({ includeInactive: true })
      ]);
      const orders = await hydrateOrders(orderRows);
      const paidSales = orders
        .filter((o) => o.status !== "cancelled" && o.payment_status === "paid")
        .reduce((s, o) => s + o.total, 0);
      const grossSales = orders
        .filter((o) => o.status !== "cancelled")
        .reduce((s, o) => s + o.total, 0);
      const lowStock = products.filter((pr) => pr.stock <= 15).length;
      return sendJson(res, 200, {
        stats: {
          paidSales,
          grossSales,
          ordersCount: orders.length,
          productsCount: products.length,
          reviewsCount: Number(reviewsRow ? reviewsRow.n : 0),
          usersCount: Number(usersRow ? usersRow.n : 0),
          lowStock
        },
        latestOrders: orders.slice(0, 8)
      });
    }

    if (method === "GET" && p === "/api/admin/orders") {
      const orderRows = await queryAll("SELECT * FROM orders ORDER BY id DESC");
      return sendJson(res, 200, { orders: await hydrateOrders(orderRows) });
    }

    const adminOrdMatch = /^\/api\/admin\/orders\/([A-Za-z0-9-]+)$/.exec(p);
    if (method === "PATCH" && adminOrdMatch) {
      const orderNo = adminOrdMatch[1];
      const body = await readJsonBody(req);
      const row = await queryOne("SELECT * FROM orders WHERE order_no = ?", [orderNo]);
      if (!row) return sendJson(res, 404, { error: "Order not found." });

      const allowed = ["pending", "packed", "shipped", "delivered", "cancelled"];
      const nextStatus = sanitizeText(body.status, 30);
      if (nextStatus && !allowed.includes(nextStatus)) {
        return sendJson(res, 400, { error: "Invalid order status." });
      }
      const nextPay = body.paymentStatus ? sanitizeText(body.paymentStatus, 30) : null;
      const allowedPay = ["pending", "paid", "failed", "refunded", "cod_pending"];
      if (nextPay && !allowedPay.includes(nextPay)) {
        return sendJson(res, 400, { error: "Invalid payment status." });
      }

      const now = new Date().toISOString();
      await withTransaction(async (tx) => {
        if (nextStatus === "cancelled" && row.status !== "cancelled") {
          await restockOrderTx(tx, row);
        }
        if (nextStatus) {
          await tx.execute("UPDATE orders SET status = ?, updated_at = ? WHERE id = ?", [nextStatus, now, row.id]);
        }
        if (nextPay) {
          await tx.execute("UPDATE orders SET payment_status = ?, updated_at = ? WHERE id = ?", [nextPay, now, row.id]);
        }
      });

      await logAudit(session.user, "order.updated", orderNo, `status=${nextStatus || row.status}, pay=${nextPay || row.payment_status}`, ip);
      return sendJson(res, 200, { order: await getOrderByNo(orderNo) });
    }

    if (method === "GET" && p === "/api/admin/payments") {
      const payments = await queryAll(
        `SELECT p.*, u.email AS customer_email, u.name AS customer_name
         FROM payments p
         LEFT JOIN users u ON u.id = p.user_id
         ORDER BY p.id DESC`
      );
      return sendJson(res, 200, {
        payments: payments.map((py) => ({ ...py, id: Number(py.id), amount: Number(py.amount) }))
      });
    }

    const refundMatch = /^\/api\/admin\/payments\/(\d+)\/refund$/.exec(p);
    if (method === "POST" && refundMatch) {
      const pid = Number(refundMatch[1]);
      const payRow = await queryOne("SELECT * FROM payments WHERE id = ?", [pid]);
      if (!payRow) return sendJson(res, 404, { error: "Payment not found." });
      if (payRow.status !== "paid") {
        return sendJson(res, 400, { error: "Only paid transactions can be refunded." });
      }
      const now = new Date().toISOString();
      await withTransaction(async (tx) => {
        await tx.execute("UPDATE payments SET status = 'refunded', updated_at = ? WHERE id = ?", [now, pid]);
        await tx.execute("UPDATE orders SET payment_status = 'refunded', status = 'cancelled', updated_at = ? WHERE id = ?", [now, payRow.order_id]);
        const ordRow = await tx.queryOne("SELECT * FROM orders WHERE id = ?", [payRow.order_id]);
        await restockOrderTx(tx, ordRow);
      });
      await logAudit(session.user, "payment.refunded", payRow.order_no, `₹${payRow.amount} (${payRow.gateway_payment_id})`, ip);
      return sendJson(res, 200, { ok: true });
    }

    if (method === "GET" && p === "/api/admin/products") {
      return sendJson(res, 200, { products: await getProducts({ includeInactive: true }) });
    }

    if (method === "POST" && p === "/api/admin/products") {
      const body = await readJsonBody(req, cfgEnv.MAX_UPLOAD_BODY_BYTES);
      const name = sanitizeText(body.name, 120);
      const category = sanitizeText(body.category, 40);
      const tagline = sanitizeText(body.tagline, 120);
      const badge = sanitizeText(body.badge, 30) || null;
      const label = sanitizeText(body.variantLabel, 40) || "500 g";
      const price = Math.max(1, Math.round(Number(body.price) || 0));
      const mrp = Math.max(price, Math.round(Number(body.mrp) || price));
      const stock = Math.max(0, Math.round(Number(body.stock) || 0));
      const description = sanitizeText(body.description, 1000) || "Small-batch organic staple from Suras Parampara.";
      const notesArr = Array.isArray(body.notes)
        ? body.notes.map((n) => sanitizeText(n, 200)).filter(Boolean).slice(0, 12)
        : String(body.notes || "").split(/\r?\n/).map((n) => sanitizeText(n, 200)).filter(Boolean).slice(0, 12);
      const ingredients = sanitizeText(body.ingredients, 600) || "Pure natural ingredients.";
      const usage = sanitizeText(body.usage, 600) || "Use as desired.";
      const storage = sanitizeText(body.storage, 600) || "Store in a cool, dry place.";
      const shippingFee = Math.max(0, Math.round(Number(body.shippingFee ?? 79) || 0));
      const freeShippingAbove = Math.max(0, Math.round(Number(body.freeShippingAbove ?? 0) || 0));
      const deliveryEstimate = sanitizeText(body.deliveryEstimate, 60) || "2–5 days";
      const packageEmail = sanitizeText(body.packageEmail, 254).toLowerCase();

      if (packageEmail && !isValidEmail(packageEmail)) {
        return sendJson(res, 400, { error: "Package email must be a valid email address." });
      }
      const validCats = CATEGORIES.map((c) => c.slug);
      if (name.length < 3 || !validCats.includes(category) || price < 1) {
        return sendJson(res, 400, { error: "Provide a valid product name, category, and price." });
      }
      let uploadedImage = null;
      if (body.imageData) {
        uploadedImage = await saveUploadedImage(body.imageData);
      }
      let slug = slugify(name);
      if (await queryOne("SELECT id FROM products WHERE slug = ?", [slug])) {
        slug += "-" + crypto.randomBytes(2).toString("hex");
      }
      const now = new Date().toISOString();
      const art = { type: "jar", bg: "#fff8d6", fill: "#e53927", lid: "#b92618", top: name.split(" ")[0].toUpperCase().slice(0, 10), bottom: "PARAMPARA" };

      let pid;
      try {
        pid = await withTransaction(async (tx) => {
          const ins = await tx.execute(
            `INSERT INTO products (
              slug, name, category, tagline, badge, concerns_json, art_json,
              description, notes_json, ingredients, usage, storage,
              shipping_fee, free_shipping_above, delivery_estimate, package_email,
              image, created_at
            )
            VALUES (?, ?, ?, ?, ?, '["wellness"]', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              slug, name, category, tagline || "Farm direct | Pure heritage", badge, JSON.stringify(art),
              description, JSON.stringify(notesArr.length ? notesArr : ["Crafted in small batches"]),
              ingredients, usage, storage,
              shippingFee, freeShippingAbove, deliveryEstimate, packageEmail,
              uploadedImage, now
            ],
            { returningId: true }
          );
          const newId = Number(ins.lastInsertRowid);
          await tx.execute(
            "INSERT INTO product_variants (product_id, label, price, mrp, stock, is_default) VALUES (?, ?, ?, ?, ?, 1)",
            [newId, label, price, mrp, stock]
          );
          return newId;
        });
      } catch (err) {
        if (uploadedImage) await deleteUploadedImage(uploadedImage);
        throw err;
      }

      await logAudit(session.user, "product.created", slug, `${name} · ₹${price} · ship ₹${shippingFee}${uploadedImage ? " (with image)" : ""}`, ip);
      const products = await getProducts({ includeInactive: true });
      return sendJson(res, 201, { product: products.find((x) => x.id === pid) });
    }

    const prodImgMatch = /^\/api\/admin\/products\/(\d+)\/image$/.exec(p);
    if (method === "POST" && prodImgMatch) {
      const pid = Number(prodImgMatch[1]);
      const prod = await queryOne("SELECT * FROM products WHERE id = ?", [pid]);
      if (!prod) return sendJson(res, 404, { error: "Product not found." });
      const body = await readJsonBody(req, cfgEnv.MAX_UPLOAD_BODY_BYTES);
      const newUrl = await saveUploadedImage(body.imageData);
      if (prod.image) await deleteUploadedImage(prod.image);
      await execute("UPDATE products SET image = ? WHERE id = ?", [newUrl, pid]);
      await logAudit(session.user, "product.image_uploaded", prod.slug, newUrl.startsWith("data:") ? "inline-image" : newUrl, ip);
      const products = await getProducts({ includeInactive: true });
      return sendJson(res, 200, { image: newUrl, product: products.find((x) => x.id === pid) });
    }

    if (method === "DELETE" && prodImgMatch) {
      const pid = Number(prodImgMatch[1]);
      const prod = await queryOne("SELECT * FROM products WHERE id = ?", [pid]);
      if (!prod) return sendJson(res, 404, { error: "Product not found." });
      if (prod.image) await deleteUploadedImage(prod.image);
      await execute("UPDATE products SET image = NULL WHERE id = ?", [pid]);
      await logAudit(session.user, "product.image_removed", prod.slug, "Reverted to default artwork", ip);
      return sendJson(res, 200, { ok: true });
    }

    const prodMatch = /^\/api\/admin\/products\/(\d+)$/.exec(p);
    if (method === "DELETE" && prodMatch) {
      const pid = Number(prodMatch[1]);
      const prod = await queryOne("SELECT * FROM products WHERE id = ?", [pid]);
      if (!prod) return sendJson(res, 404, { error: "Product not found." });
      if (prod.image) await deleteUploadedImage(prod.image);
      await execute("DELETE FROM products WHERE id = ?", [pid]);
      await logAudit(session.user, "product.deleted", prod.slug, `Deleted ${prod.name}`, ip);
      return sendJson(res, 200, { ok: true });
    }
    if (method === "PATCH" && prodMatch) {
      const pid = Number(prodMatch[1]);
      const body = await readJsonBody(req);
      const prod = await queryOne("SELECT * FROM products WHERE id = ?", [pid]);
      if (!prod) return sendJson(res, 404, { error: "Product not found." });

      if (body.packageEmail !== undefined) {
        const cleanEmail = sanitizeText(body.packageEmail, 254).toLowerCase();
        if (cleanEmail && !isValidEmail(cleanEmail)) {
          return sendJson(res, 400, { error: "Package email must be a valid email address." });
        }
        await execute("UPDATE products SET package_email = ? WHERE id = ?", [cleanEmail, pid]);
      }

      const validCats = CATEGORIES.map((c) => c.slug);
      if (body.name !== undefined && sanitizeText(body.name, 120).length >= 3) {
        await execute("UPDATE products SET name = ? WHERE id = ?", [sanitizeText(body.name, 120), pid]);
      }
      if (body.category !== undefined && validCats.includes(sanitizeText(body.category, 40))) {
        await execute("UPDATE products SET category = ? WHERE id = ?", [sanitizeText(body.category, 40), pid]);
      }
      if (body.tagline !== undefined) {
        await execute("UPDATE products SET tagline = ? WHERE id = ?", [sanitizeText(body.tagline, 120), pid]);
      }
      if (body.badge !== undefined) {
        const b = sanitizeText(body.badge, 30);
        await execute("UPDATE products SET badge = ? WHERE id = ?", [b || null, pid]);
      }
      if (body.description !== undefined) {
        await execute("UPDATE products SET description = ? WHERE id = ?", [sanitizeText(body.description, 1000), pid]);
      }
      if (body.notes !== undefined) {
        const notesArr = Array.isArray(body.notes)
          ? body.notes.map((n) => sanitizeText(n, 200)).filter(Boolean).slice(0, 12)
          : String(body.notes).split(/\r?\n/).map((n) => sanitizeText(n, 200)).filter(Boolean).slice(0, 12);
        await execute("UPDATE products SET notes_json = ? WHERE id = ?", [JSON.stringify(notesArr), pid]);
      }
      if (body.ingredients !== undefined) {
        await execute("UPDATE products SET ingredients = ? WHERE id = ?", [sanitizeText(body.ingredients, 600), pid]);
      }
      if (body.usage !== undefined) {
        await execute("UPDATE products SET usage = ? WHERE id = ?", [sanitizeText(body.usage, 600), pid]);
      }
      if (body.storage !== undefined) {
        await execute("UPDATE products SET storage = ? WHERE id = ?", [sanitizeText(body.storage, 600), pid]);
      }
      if (body.shippingFee !== undefined) {
        await execute("UPDATE products SET shipping_fee = ? WHERE id = ?", [Math.max(0, Math.round(Number(body.shippingFee) || 0)), pid]);
      }
      if (body.freeShippingAbove !== undefined) {
        await execute("UPDATE products SET free_shipping_above = ? WHERE id = ?", [Math.max(0, Math.round(Number(body.freeShippingAbove) || 0)), pid]);
      }
      if (body.deliveryEstimate !== undefined) {
        await execute("UPDATE products SET delivery_estimate = ? WHERE id = ?", [sanitizeText(body.deliveryEstimate, 60) || "2–5 days", pid]);
      }

      if (body.price !== undefined || body.mrp !== undefined || body.stock !== undefined || body.variantLabel !== undefined) {
        const defVar = await queryOne(
          "SELECT * FROM product_variants WHERE product_id = ? ORDER BY is_default DESC, id ASC LIMIT 1",
          [pid]
        );
        if (defVar) {
          const curPrice = Number(defVar.price);
          const curMrp = Number(defVar.mrp);
          const curStock = Number(defVar.stock);
          const newLabel = body.variantLabel !== undefined ? (sanitizeText(body.variantLabel, 40) || defVar.label) : defVar.label;
          const newPrice = body.price !== undefined ? Math.max(1, Math.round(Number(body.price) || curPrice)) : curPrice;
          const newMrp = body.mrp !== undefined ? Math.max(newPrice, Math.round(Number(body.mrp) || curMrp)) : Math.max(newPrice, curMrp);
          const newStock = body.stock !== undefined ? Math.max(0, Math.round(Number(body.stock) || 0)) : curStock;
          await execute(
            "UPDATE product_variants SET label = ?, price = ?, mrp = ?, stock = ? WHERE id = ?",
            [newLabel, newPrice, newMrp, newStock, defVar.id]
          );
        }
      }
      if (body.isActive !== undefined) {
        await execute("UPDATE products SET is_active = ? WHERE id = ?", [body.isActive ? 1 : 0, pid]);
      }
      await logAudit(session.user, "product.updated", prod.slug, "Updated details/pricing/shipping", ip);
      const products = await getProducts({ includeInactive: true });
      return sendJson(res, 200, { product: products.find((x) => x.id === pid) });
    }

    if (method === "GET" && p === "/api/admin/reviews") {
      const [reviews, products] = await Promise.all([
        queryAll("SELECT * FROM reviews ORDER BY id DESC"),
        getProducts({ includeInactive: true })
      ]);
      const prodMap = new Map(products.map((pr) => [pr.slug, pr.name]));
      return sendJson(res, 200, {
        reviews: reviews.map((r) => ({ ...r, id: Number(r.id), rating: Number(r.rating), product: prodMap.get(r.product_slug) || r.product_slug }))
      });
    }

    const revDelMatch = /^\/api\/admin\/reviews\/(\d+)$/.exec(p);
    if (method === "DELETE" && revDelMatch) {
      const rid = Number(revDelMatch[1]);
      await execute("DELETE FROM reviews WHERE id = ?", [rid]);
      await logAudit(session.user, "review.deleted", String(rid), "Removed by admin", ip);
      return sendJson(res, 200, { ok: true });
    }

    if (method === "GET" && p === "/api/admin/users") {
      const users = await queryAll(
        `SELECT u.id, u.name, u.email, u.role, u.city, u.phone, u.created_at, u.last_login_at,
                (SELECT COUNT(*) FROM orders o WHERE o.user_id = u.id) AS orders_count
         FROM users u
         ORDER BY u.id DESC`
      );
      return sendJson(res, 200, {
        users: users.map((u) => ({ ...u, id: Number(u.id), orders_count: Number(u.orders_count) }))
      });
    }

    if (method === "GET" && p === "/api/admin/audit") {
      const logs = await queryAll("SELECT * FROM audit_logs ORDER BY id DESC LIMIT 120");
      return sendJson(res, 200, { logs });
    }

    if (method === "PATCH" && p === "/api/admin/config") {
      const body = await readJsonBody(req);
      const current = await getConfig();
      if (body.brand) {
        if (body.brand.name) current.brand.name = sanitizeText(body.brand.name, 60);
        if (body.brand.sub !== undefined) current.brand.sub = sanitizeText(body.brand.sub, 80);
        if (body.brand.announcement !== undefined) current.brand.announcement = sanitizeText(body.brand.announcement, 240);
      }
      if (body.hero) {
        if (body.hero.title !== undefined) current.hero.title = sanitizeText(body.hero.title, 100);
        if (body.hero.em !== undefined) current.hero.em = sanitizeText(body.hero.em, 100);
        if (body.hero.sub !== undefined) current.hero.sub = sanitizeText(body.hero.sub, 260);
      }
      if (body.theme) {
        if (isValidHex(body.theme.primary)) current.theme.primary = body.theme.primary;
        if (isValidHex(body.theme.terra)) current.theme.terra = body.theme.terra;
        if (isValidHex(body.theme.accent)) current.theme.accent = body.theme.accent;
        if (isValidHex(body.theme.cream)) current.theme.cream = body.theme.cream;
      }
      if (body.shop) {
        if (body.shop.freeShippingAbove !== undefined) current.shop.freeShippingAbove = Math.max(0, Number(body.shop.freeShippingAbove) || 0);
        if (body.shop.shippingFee !== undefined) current.shop.shippingFee = Math.max(0, Number(body.shop.shippingFee) || 0);
        if (body.shop.taxRate !== undefined) current.shop.taxRate = Math.min(28, Math.max(0, Number(body.shop.taxRate) || 0));
      }
      await saveConfig(current);
      await logAudit(session.user, "config.updated", "store-settings", "Updated branding/settings", ip);
      return sendJson(res, 200, { cfg: current });
    }

    if (method === "GET" && p === "/api/admin/export") {
      const [cfg, products, orderRows, reviews, payments] = await Promise.all([
        getConfig(),
        getProducts({ includeInactive: true }),
        queryAll("SELECT * FROM orders ORDER BY id DESC"),
        queryAll("SELECT * FROM reviews ORDER BY id DESC"),
        queryAll("SELECT id, order_no, provider, gateway_order_id, gateway_payment_id, method, method_detail, amount, status, created_at FROM payments ORDER BY id DESC")
      ]);
      const backup = {
        exportedAt: new Date().toISOString(),
        cfg,
        products,
        orders: await hydrateOrders(orderRows),
        reviews,
        payments
      };
      await logAudit(session.user, "backup.exported", "json", "Exported store backup", ip);
      return sendJson(res, 200, backup, {
        "Content-Disposition": 'attachment; filename="suras-parampara-backup.json"'
      });
    }

    return sendJson(res, 404, { error: "Admin endpoint not found." });
  }

  return sendJson(res, 404, { error: `API endpoint not found (${sanitizeText(p, 80)}).` });
}

function normalizeRewrittenSegment(raw) {
  let seg = String(Array.isArray(raw) ? raw.join("/") : raw || "").trim();
  try { seg = decodeURIComponent(seg); } catch {}
  seg = seg.replace(/^\/+/, "").replace(/\/+$/, "");
  if (seg.startsWith("api/")) seg = seg.slice(4);
  return seg;
}

function resolveRequestUrl(req) {
  const host = getRequestHost(req) || "localhost";
  const url = new URL(req.url || "/", `http://${host}`);
  const normPath = url.pathname.replace(/\/+$/, "") || "/";

  const isRewriteTarget = (
    normPath === "/api/index" ||
    normPath === "/api/index.js" ||
    normPath === "/api" ||
    normPath === "/index" ||
    normPath === "/index.js"
  );

  // Restore original /api/<path> pathname when rewritten by Vercel to /api/index
  if (isRewriteTarget) {
    // 1. Check query string (__path or path)
    for (const key of ["__path", "path"]) {
      const vals = url.searchParams.getAll(key);
      if (vals.length > 0) {
        url.searchParams.delete(key);
        const seg = normalizeRewrittenSegment(vals.join("/"));
        if (seg && seg !== "index" && seg !== "index.js") {
          url.pathname = "/api/" + seg;
          return url;
        }
      }
    }

    // 2. Check Vercel-populated req.query object (in case req.url was stripped)
    if (req.query && typeof req.query === "object") {
      for (const key of ["__path", "path"]) {
        if (req.query[key] !== undefined && req.query[key] !== null) {
          const seg = normalizeRewrittenSegment(req.query[key]);
          if (seg && seg !== "index" && seg !== "index.js") {
            url.pathname = "/api/" + seg;
            return url;
          }
        }
      }
    }

    // 3. Check Vercel's x-now-route-matches header (e.g. "1=bootstrap" or "__path=bootstrap")
    const routeMatches = req.headers["x-now-route-matches"];
    if (routeMatches) {
      const rm = new URLSearchParams(String(routeMatches));
      const rawMatch = rm.get("__path") || rm.get("path") || rm.get("1") || "";
      const seg = normalizeRewrittenSegment(rawMatch);
      if (seg && seg !== "index" && seg !== "index.js") {
        url.pathname = "/api/" + seg;
        return url;
      }
    }

    // 4. Check proxy/runtime original URL headers
    const rawHeader = req.originalUrl
      || req.headers["x-vercel-original-url"]
      || req.headers["x-forwarded-uri"]
      || req.headers["x-invoke-path"]
      || "";
    if (rawHeader) {
      try {
        const hdrUrl = new URL(String(rawHeader), `http://${host}`);
        const hdrPath = hdrUrl.pathname.replace(/\/+$/, "") || "/";
        if (hdrPath.startsWith("/api/") && hdrPath !== "/api/index" && hdrPath !== "/api/index.js") {
          hdrUrl.searchParams.forEach((v, k) => {
            if (!url.searchParams.has(k)) url.searchParams.set(k, v);
          });
          url.pathname = hdrPath;
          return url;
        }
      } catch {}
    }

    // 5. Check x-matched-path header
    const matched = String(req.headers["x-matched-path"] || "").replace(/\/+$/, "");
    if (matched.startsWith("/api/") && matched !== "/api/index" && matched !== "/api/index.js" && !matched.includes("[")) {
      url.pathname = matched;
      return url;
    }
  } else if (normPath.startsWith("/api/") && normPath !== url.pathname) {
    url.pathname = normPath;
  }

  return url;
}

async function requestHandler(req, res) {
  try {
    const url = resolveRequestUrl(req);
    if (url.pathname.startsWith("/api/")) {
      await ensureDbReady();
      await handleApi(req, res, url);
    } else if (req.method === "GET" || req.method === "HEAD") {
      serveStatic(req, res, url.pathname);
    } else {
      res.writeHead(405);
      res.end("Method Not Allowed");
    }
  } catch (err) {
    console.error("[server error]", err && err.message ? err.message : err);
    if (!res.headersSent) {
      sendJson(res, err.status || 500, { error: err.status ? err.message : "Internal server error." });
    }
  }
}

if (require.main === module) {
  ensureDbReady()
    .then(() => {
      const bootstrapNotice = getBootstrapNotice();
      const server = http.createServer(requestHandler);
      server.listen(cfgEnv.PORT, cfgEnv.HOST, () => {
        console.log(`\n==================================================`);
        console.log(`  SURAS PARAMPARA — Secure Storefront Server`);
        console.log(`  URL: http://${cfgEnv.HOST}:${cfgEnv.PORT}`);
        console.log(`  Database: ${DB_MODE.toUpperCase()} | Storage: ${getStorageMode().toUpperCase()}`);
        console.log(`  Payment Provider: ${PAYMENT_PROVIDER.toUpperCase()}`);
        if (bootstrapNotice) {
          console.log(`--------------------------------------------------`);
          console.log(`  INITIAL ADMIN ACCOUNT CREATED (save these now!):`);
          console.log(`  Email:    ${bootstrapNotice.email}`);
          console.log(`  Password: ${bootstrapNotice.password}`);
          console.log(`  Login at the normal user login page: /#/login`);
          if (bootstrapNotice.generated) {
            console.log(`  (Change this password after your first sign-in!)`);
          }
        }
        console.log(`==================================================\n`);
      });
    })
    .catch((err) => {
      console.error("Failed to initialize database:", err);
      process.exit(1);
    });
}

module.exports = requestHandler;
