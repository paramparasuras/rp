"use strict";

const crypto = require("node:crypto");
const {
  DB_PATH,
  DATABASE_URL,
  DB_MODE,
  IS_VERCEL,
  PG_SSL_REJECT_UNAUTHORIZED,
  SESSION_TTL_MS
} = require("./config");
const { DEFAULT_CFG, CATEGORIES, CONCERNS, COUPONS, CATEGORY_COPY, RAW_PRODUCTS } = require("./seed-data");
const { hashPassword, sha256, generateToken } = require("./auth");

let pgPool = null;
let sqliteDb = null;
let sqliteTxChain = Promise.resolve();
let initPromise = null;
let bootstrapNotice = null;

function isLocalPostgresUrl(urlStr) {
  try {
    const u = new URL(urlStr);
    return ["localhost", "127.0.0.1", "::1"].includes(u.hostname);
  } catch {
    return false;
  }
}

function getPool() {
  if (!pgPool) {
    const { Pool } = require("pg");
    const useSsl = !isLocalPostgresUrl(DATABASE_URL) || /sslmode=require/i.test(DATABASE_URL);
    pgPool = new Pool({
      connectionString: DATABASE_URL,
      ssl: useSsl ? { rejectUnauthorized: PG_SSL_REJECT_UNAUTHORIZED } : false,
      max: IS_VERCEL ? 3 : 10,
      idleTimeoutMillis: 10000,
      connectionTimeoutMillis: 10000
    });
  }
  return pgPool;
}

function getSqlite() {
  if (!sqliteDb) {
    const { DatabaseSync } = require("node:sqlite");
    sqliteDb = new DatabaseSync(DB_PATH);
    sqliteDb.exec("PRAGMA journal_mode = WAL;");
    sqliteDb.exec("PRAGMA foreign_keys = ON;");
  }
  return sqliteDb;
}

// Convert SQLite-style `?` placeholders into PostgreSQL `$1, $2, ...`,
// ignoring `?` inside single-quoted SQL string literals.
function toPgPlaceholders(sql) {
  let out = "";
  let idx = 0;
  let inSingle = false;
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    if (ch === "'") {
      out += ch;
      if (inSingle && sql[i + 1] === "'") {
        out += "'";
        i++;
      } else {
        inSingle = !inSingle;
      }
    } else if (ch === "?" && !inSingle) {
      idx += 1;
      out += "$" + idx;
    } else {
      out += ch;
    }
  }
  return out;
}

function normalizePgParams(params = []) {
  return params.map((p) => (p === undefined ? null : p));
}

function makePgRunner(client) {
  return {
    async queryAll(sql, params = []) {
      const res = await client.query(toPgPlaceholders(sql), normalizePgParams(params));
      return res.rows;
    },
    async queryOne(sql, params = []) {
      const res = await client.query(toPgPlaceholders(sql), normalizePgParams(params));
      return res.rows[0] || null;
    },
    async execute(sql, params = [], opts = {}) {
      let querySql = toPgPlaceholders(sql);
      if (opts.returningId && !/\breturning\b/i.test(querySql)) {
        querySql = querySql.replace(/;\s*$/, "") + " RETURNING id";
      }
      const res = await client.query(querySql, normalizePgParams(params));
      const row = opts.returningId ? res.rows[0] : null;
      return {
        changes: Number(res.rowCount || 0),
        lastInsertRowid: row && row.id != null ? Number(row.id) : null
      };
    },
    async execScript(sql) {
      await client.query(sql);
    }
  };
}

function makeSqliteRunner(db) {
  return {
    async queryAll(sql, params = []) {
      return db.prepare(sql).all(...params);
    },
    async queryOne(sql, params = []) {
      return db.prepare(sql).get(...params) || null;
    },
    async execute(sql, params = []) {
      const info = db.prepare(sql).run(...params);
      return {
        changes: Number(info.changes || 0),
        lastInsertRowid: info.lastInsertRowid != null ? Number(info.lastInsertRowid) : null
      };
    },
    async execScript(sql) {
      db.exec(sql);
    }
  };
}

function getDefaultRunner() {
  return DB_MODE === "postgres" ? makePgRunner(getPool()) : makeSqliteRunner(getSqlite());
}

async function queryAll(sql, params = []) {
  return getDefaultRunner().queryAll(sql, params);
}

async function queryOne(sql, params = []) {
  return getDefaultRunner().queryOne(sql, params);
}

async function execute(sql, params = [], opts = {}) {
  return getDefaultRunner().execute(sql, params, opts);
}

async function withTransaction(fn) {
  if (DB_MODE === "postgres") {
    const client = await getPool().connect();
    try {
      await client.query("BEGIN");
      const result = await fn(makePgRunner(client));
      await client.query("COMMIT");
      return result;
    } catch (err) {
      try { await client.query("ROLLBACK"); } catch {}
      throw err;
    } finally {
      client.release();
    }
  }

  // Serialize async SQLite transactions so concurrent requests don't interleave.
  const run = sqliteTxChain.then(async () => {
    const db = getSqlite();
    db.exec("BEGIN IMMEDIATE");
    try {
      const result = await fn(makeSqliteRunner(db));
      db.exec("COMMIT");
      return result;
    } catch (err) {
      try { db.exec("ROLLBACK"); } catch {}
      throw err;
    }
  });
  sqliteTxChain = run.catch(() => {});
  return run;
}

const POSTGRES_SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS users (
    id SERIAL PRIMARY KEY,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
    city TEXT NOT NULL DEFAULT '',
    phone TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    last_login_at TEXT
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    csrf_token TEXT NOT NULL,
    user_agent TEXT NOT NULL DEFAULT '',
    ip TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    expires_at BIGINT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS products (
    id SERIAL PRIMARY KEY,
    slug TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    category TEXT NOT NULL,
    tagline TEXT NOT NULL DEFAULT '',
    badge TEXT,
    concerns_json TEXT NOT NULL DEFAULT '[]',
    art_json TEXT NOT NULL DEFAULT '{}',
    description TEXT NOT NULL DEFAULT '',
    notes_json TEXT NOT NULL DEFAULT '[]',
    ingredients TEXT NOT NULL DEFAULT '',
    usage TEXT NOT NULL DEFAULT '',
    storage TEXT NOT NULL DEFAULT '',
    shipping_fee INTEGER NOT NULL DEFAULT 79,
    free_shipping_above INTEGER NOT NULL DEFAULT 999,
    delivery_estimate TEXT NOT NULL DEFAULT '2–5 days',
    package_email TEXT NOT NULL DEFAULT '',
    image TEXT,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS product_variants (
    id SERIAL PRIMARY KEY,
    product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    label TEXT NOT NULL,
    price INTEGER NOT NULL,
    mrp INTEGER NOT NULL,
    stock INTEGER NOT NULL DEFAULT 0,
    is_default INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS coupons (
    code TEXT PRIMARY KEY,
    type TEXT NOT NULL CHECK (type IN ('pct', 'flat')),
    value INTEGER NOT NULL,
    min_subtotal INTEGER NOT NULL DEFAULT 0,
    label TEXT NOT NULL DEFAULT '',
    is_active INTEGER NOT NULL DEFAULT 1
  );

  CREATE TABLE IF NOT EXISTS orders (
    id SERIAL PRIMARY KEY,
    order_no TEXT NOT NULL UNIQUE,
    user_id INTEGER NOT NULL REFERENCES users(id),
    idempotency_key TEXT UNIQUE,
    customer_name TEXT NOT NULL,
    phone TEXT NOT NULL DEFAULT '',
    address TEXT NOT NULL,
    city TEXT NOT NULL,
    state TEXT NOT NULL,
    pincode TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'awaiting_payment' CHECK (status IN ('awaiting_payment', 'pending', 'packed', 'shipped', 'delivered', 'cancelled')),
    payment_method TEXT NOT NULL DEFAULT 'online',
    payment_status TEXT NOT NULL DEFAULT 'pending' CHECK (payment_status IN ('pending', 'paid', 'failed', 'refunded', 'cod_pending')),
    subtotal INTEGER NOT NULL,
    discount INTEGER NOT NULL DEFAULT 0,
    coupon_code TEXT,
    shipping INTEGER NOT NULL DEFAULT 0,
    tax INTEGER NOT NULL DEFAULT 0,
    tax_rate DOUBLE PRECISION NOT NULL DEFAULT 5,
    total INTEGER NOT NULL,
    eta TEXT NOT NULL,
    restocked INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS order_items (
    id SERIAL PRIMARY KEY,
    order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    product_id INTEGER NOT NULL,
    variant_id INTEGER NOT NULL,
    product_name TEXT NOT NULL,
    variant_label TEXT NOT NULL,
    price INTEGER NOT NULL,
    qty INTEGER NOT NULL,
    shipping_fee INTEGER NOT NULL DEFAULT 0,
    package_email TEXT NOT NULL DEFAULT '',
    delivery_estimate TEXT NOT NULL DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS payments (
    id SERIAL PRIMARY KEY,
    order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    order_no TEXT NOT NULL,
    user_id INTEGER NOT NULL,
    provider TEXT NOT NULL,
    gateway_order_id TEXT NOT NULL UNIQUE,
    gateway_payment_id TEXT,
    method TEXT,
    method_detail TEXT,
    amount INTEGER NOT NULL,
    currency TEXT NOT NULL DEFAULT 'INR',
    status TEXT NOT NULL DEFAULT 'created' CHECK (status IN ('created', 'paid', 'failed', 'refunded')),
    signature_verified INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS reviews (
    id SERIAL PRIMARY KEY,
    product_slug TEXT NOT NULL,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    city TEXT NOT NULL DEFAULT '',
    rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
    body TEXT NOT NULL,
    verified_purchase INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS audit_logs (
    id SERIAL PRIMARY KEY,
    actor_user_id INTEGER,
    actor_email TEXT,
    action TEXT NOT NULL,
    target TEXT NOT NULL DEFAULT '',
    details TEXT NOT NULL DEFAULT '',
    ip TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
  CREATE INDEX IF NOT EXISTS idx_orders_user ON orders(user_id);
  CREATE INDEX IF NOT EXISTS idx_reviews_slug ON reviews(product_slug);
  CREATE INDEX IF NOT EXISTS idx_payments_order ON payments(order_id);
`;

const SQLITE_SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK(role IN ('user', 'admin')) DEFAULT 'user',
    city TEXT NOT NULL DEFAULT '',
    phone TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    last_login_at TEXT
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,
    csrf_token TEXT NOT NULL,
    user_agent TEXT NOT NULL DEFAULT '',
    ip TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS products (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    slug TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    category TEXT NOT NULL,
    tagline TEXT NOT NULL DEFAULT '',
    badge TEXT,
    concerns_json TEXT NOT NULL DEFAULT '[]',
    art_json TEXT NOT NULL DEFAULT '{}',
    description TEXT NOT NULL DEFAULT '',
    notes_json TEXT NOT NULL DEFAULT '[]',
    ingredients TEXT NOT NULL DEFAULT '',
    usage TEXT NOT NULL DEFAULT '',
    storage TEXT NOT NULL DEFAULT '',
    image TEXT,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS product_variants (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    product_id INTEGER NOT NULL,
    label TEXT NOT NULL,
    price INTEGER NOT NULL,
    mrp INTEGER NOT NULL,
    stock INTEGER NOT NULL DEFAULT 0,
    is_default INTEGER NOT NULL DEFAULT 0,
    FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS coupons (
    code TEXT PRIMARY KEY,
    type TEXT NOT NULL CHECK(type IN ('pct', 'flat')),
    value INTEGER NOT NULL,
    min_subtotal INTEGER NOT NULL DEFAULT 0,
    label TEXT NOT NULL DEFAULT '',
    is_active INTEGER NOT NULL DEFAULT 1
  );

  CREATE TABLE IF NOT EXISTS orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_no TEXT NOT NULL UNIQUE,
    user_id INTEGER NOT NULL,
    idempotency_key TEXT UNIQUE,
    customer_name TEXT NOT NULL,
    phone TEXT NOT NULL DEFAULT '',
    address TEXT NOT NULL,
    city TEXT NOT NULL,
    state TEXT NOT NULL,
    pincode TEXT NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('awaiting_payment', 'pending', 'packed', 'shipped', 'delivered', 'cancelled')) DEFAULT 'awaiting_payment',
    payment_method TEXT NOT NULL DEFAULT 'online',
    payment_status TEXT NOT NULL CHECK(payment_status IN ('pending', 'paid', 'failed', 'refunded', 'cod_pending')) DEFAULT 'pending',
    subtotal INTEGER NOT NULL,
    discount INTEGER NOT NULL DEFAULT 0,
    coupon_code TEXT,
    shipping INTEGER NOT NULL DEFAULT 0,
    tax INTEGER NOT NULL DEFAULT 0,
    tax_rate REAL NOT NULL DEFAULT 5,
    total INTEGER NOT NULL,
    eta TEXT NOT NULL,
    restocked INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id)
  );

  CREATE TABLE IF NOT EXISTS order_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id INTEGER NOT NULL,
    product_id INTEGER NOT NULL,
    variant_id INTEGER NOT NULL,
    product_name TEXT NOT NULL,
    variant_label TEXT NOT NULL,
    price INTEGER NOT NULL,
    qty INTEGER NOT NULL,
    FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS payments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id INTEGER NOT NULL,
    order_no TEXT NOT NULL,
    user_id INTEGER NOT NULL,
    provider TEXT NOT NULL,
    gateway_order_id TEXT NOT NULL UNIQUE,
    gateway_payment_id TEXT,
    method TEXT,
    method_detail TEXT,
    amount INTEGER NOT NULL,
    currency TEXT NOT NULL DEFAULT 'INR',
    status TEXT NOT NULL CHECK(status IN ('created', 'paid', 'failed', 'refunded')) DEFAULT 'created',
    signature_verified INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS reviews (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    product_slug TEXT NOT NULL,
    user_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    city TEXT NOT NULL DEFAULT '',
    rating INTEGER NOT NULL CHECK(rating BETWEEN 1 AND 5),
    body TEXT NOT NULL,
    verified_purchase INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS audit_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    actor_user_id INTEGER,
    actor_email TEXT,
    action TEXT NOT NULL,
    target TEXT NOT NULL DEFAULT '',
    details TEXT NOT NULL DEFAULT '',
    ip TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
  CREATE INDEX IF NOT EXISTS idx_orders_user ON orders(user_id);
  CREATE INDEX IF NOT EXISTS idx_reviews_slug ON reviews(product_slug);
  CREATE INDEX IF NOT EXISTS idx_payments_order ON payments(order_id);
`;

function ensureSqliteColumn(db, table, column, definition) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
  if (!cols.includes(column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

async function initSchema() {
  if (DB_MODE === "postgres") {
    await getDefaultRunner().execScript(POSTGRES_SCHEMA_SQL);
    return;
  }
  const db = getSqlite();
  db.exec(SQLITE_SCHEMA_SQL);
  ensureSqliteColumn(db, "products", "shipping_fee", "INTEGER NOT NULL DEFAULT 79");
  ensureSqliteColumn(db, "products", "free_shipping_above", "INTEGER NOT NULL DEFAULT 999");
  ensureSqliteColumn(db, "products", "delivery_estimate", "TEXT NOT NULL DEFAULT '2–5 days'");
  ensureSqliteColumn(db, "products", "package_email", "TEXT NOT NULL DEFAULT ''");
  ensureSqliteColumn(db, "order_items", "shipping_fee", "INTEGER NOT NULL DEFAULT 0");
  ensureSqliteColumn(db, "order_items", "package_email", "TEXT NOT NULL DEFAULT ''");
  ensureSqliteColumn(db, "order_items", "delivery_estimate", "TEXT NOT NULL DEFAULT ''");
}

async function seedDatabase() {
  const now = new Date().toISOString();

  const hasCfg = await queryOne("SELECT key FROM settings WHERE key = ?", ["cfg"]);
  if (!hasCfg) {
    await execute(
      "INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT (key) DO NOTHING",
      ["cfg", JSON.stringify(DEFAULT_CFG), now]
    );
  }

  for (const c of COUPONS) {
    await execute(
      `INSERT INTO coupons (code, type, value, min_subtotal, label, is_active)
       VALUES (?, ?, ?, ?, ?, 1)
       ON CONFLICT (code) DO NOTHING`,
      [c.code, c.type, c.value, c.minSubtotal, c.label]
    );
  }

  const prodCountRow = await queryOne("SELECT COUNT(*) AS n FROM products");
  const prodCount = Number(prodCountRow ? prodCountRow.n : 0);
  if (prodCount === 0) {
    await withTransaction(async (tx) => {
      const recheck = await tx.queryOne("SELECT COUNT(*) AS n FROM products");
      if (Number(recheck ? recheck.n : 0) > 0) return;

      for (const [slug, name, category, tagline, badge, concerns, variants, art] of RAW_PRODUCTS) {
        const copy = CATEGORY_COPY[category] || CATEGORY_COPY.atta;
        const res = await tx.execute(
          `INSERT INTO products (
            slug, name, category, tagline, badge, concerns_json, art_json,
            description, notes_json, ingredients, usage, storage, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            slug, name, category, tagline, badge || null,
            JSON.stringify(concerns), JSON.stringify(art),
            copy.description, JSON.stringify(copy.notes),
            copy.ingredients, copy.usage, copy.storage, now
          ],
          { returningId: true }
        );
        const pid = Number(res.lastInsertRowid);
        for (let idx = 0; idx < variants.length; idx++) {
          const [label, price, mrp, stock] = variants[idx];
          await tx.execute(
            `INSERT INTO product_variants (product_id, label, price, mrp, stock, is_default)
             VALUES (?, ?, ?, ?, ?, ?)`,
            [pid, label, price, mrp, stock, idx === 0 ? 1 : 0]
          );
        }
      }
    });
  }

  // Bootstrap first admin account (never hardcoded password in source!)
  const adminCountRow = await queryOne("SELECT COUNT(*) AS n FROM users WHERE role = 'admin'");
  const adminCount = Number(adminCountRow ? adminCountRow.n : 0);
  let notice = null;
  if (adminCount === 0) {
    const email = (process.env.ADMIN_EMAIL || "admin@surasparampara.local").trim().toLowerCase();
    let password = process.env.ADMIN_PASSWORD || "";
    const generated = !password;
    if (!password) {
      password = "SP-" + crypto.randomBytes(9).toString("base64url") + "9!";
    }
    const existing = await queryOne("SELECT id FROM users WHERE email = ?", [email]);
    if (existing) {
      await execute(
        "UPDATE users SET role = 'admin', password_hash = ? WHERE id = ?",
        [hashPassword(password), existing.id]
      );
    } else {
      await execute(
        `INSERT INTO users (name, email, password_hash, role, city, created_at)
         VALUES (?, ?, ?, 'admin', 'Pune', ?)`,
        ["Store Admin", email, hashPassword(password), now]
      );
    }
    notice = { email, password, generated };
  }

  return notice;
}

function ensureDbReady() {
  if (!initPromise) {
    initPromise = (async () => {
      await initSchema();
      bootstrapNotice = await seedDatabase();
    })().catch((err) => {
      initPromise = null;
      throw err;
    });
  }
  return initPromise;
}

function getBootstrapNotice() {
  return bootstrapNotice;
}

async function getConfig() {
  const row = await queryOne("SELECT value FROM settings WHERE key = ?", ["cfg"]);
  if (!row) return structuredClone(DEFAULT_CFG);
  try {
    return JSON.parse(row.value);
  } catch {
    return structuredClone(DEFAULT_CFG);
  }
}

async function saveConfig(cfg) {
  await execute(
    `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = EXCLUDED.updated_at`,
    ["cfg", JSON.stringify(cfg), new Date().toISOString()]
  );
}

async function getProducts({ includeInactive = false } = {}) {
  const prodRows = includeInactive
    ? await queryAll("SELECT * FROM products ORDER BY id ASC")
    : await queryAll("SELECT * FROM products WHERE is_active = 1 ORDER BY id ASC");
  const varRows = await queryAll("SELECT * FROM product_variants ORDER BY id ASC");
  const revStats = await queryAll(
    DB_MODE === "postgres"
      ? `SELECT product_slug, COUNT(*) AS cnt, ROUND(AVG(rating)::numeric, 1)::float8 AS avg_rating
         FROM reviews GROUP BY product_slug`
      : `SELECT product_slug, COUNT(*) AS cnt, ROUND(AVG(rating), 1) AS avg_rating
         FROM reviews GROUP BY product_slug`
  );

  const varByProd = new Map();
  for (const v of varRows) {
    if (!varByProd.has(v.product_id)) varByProd.set(v.product_id, []);
    varByProd.get(v.product_id).push({
      id: Number(v.id),
      label: v.label,
      price: Number(v.price),
      mrp: Number(v.mrp),
      stock: Number(v.stock),
      isDefault: Boolean(v.is_default)
    });
  }
  const revMap = new Map(
    revStats.map((r) => [r.product_slug, { cnt: Number(r.cnt), avg_rating: Number(r.avg_rating) }])
  );
  const catMap = new Map(CATEGORIES.map((c) => [c.slug, c.name]));

  return prodRows.map((p) => {
    const variants = varByProd.get(p.id) || [];
    const def = variants.find((v) => v.isDefault) || variants[0] || { price: 0, mrp: 0, label: "", stock: 0 };
    const st = revMap.get(p.slug);
    return {
      id: Number(p.id),
      slug: p.slug,
      name: p.name,
      category: p.category,
      categoryName: catMap.get(p.category) || p.category,
      tagline: p.tagline,
      badge: p.badge,
      concerns: JSON.parse(p.concerns_json || "[]"),
      art: JSON.parse(p.art_json || "{}"),
      description: p.description,
      notes: JSON.parse(p.notes_json || "[]"),
      ingredients: p.ingredients,
      usage: p.usage,
      storage: p.storage,
      image: p.image || null,
      isActive: Boolean(p.is_active),
      shippingFee: Number(p.shipping_fee ?? 79),
      freeShippingAbove: Number(p.free_shipping_above ?? 999),
      deliveryEstimate: p.delivery_estimate || "2–5 days",
      packageEmail: p.package_email || "",
      variants,
      price: def.price,
      mrp: def.mrp,
      weight: def.label,
      off: def.mrp > def.price ? Math.round((1 - def.price / def.mrp) * 100) : 0,
      stock: variants.reduce((n, v) => n + Math.max(0, v.stock), 0),
      reviews: st ? st.cnt : 0,
      rating: st ? st.avg_rating : 0
    };
  });
}

async function getOrderByNo(orderNo) {
  const o = await queryOne("SELECT * FROM orders WHERE order_no = ?", [orderNo]);
  if (!o) return null;
  const items = await queryAll("SELECT * FROM order_items WHERE order_id = ? ORDER BY id ASC", [o.id]);
  const payments = await queryAll(
    `SELECT id, provider, gateway_order_id, gateway_payment_id, method, method_detail,
            amount, currency, status, signature_verified, created_at, updated_at
     FROM payments WHERE order_id = ? ORDER BY id DESC`,
    [o.id]
  );
  return {
    id: Number(o.id),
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
    items: items.map((i) => ({
      product_id: Number(i.product_id),
      variant_id: Number(i.variant_id),
      name: i.product_name,
      variant_label: i.variant_label,
      price: Number(i.price),
      qty: Number(i.qty),
      shipping_fee: Number(i.shipping_fee || 0),
      package_email: i.package_email || "",
      delivery_estimate: i.delivery_estimate || ""
    })),
    payments: payments.map((p) => ({
      ...p,
      id: Number(p.id),
      amount: Number(p.amount)
    }))
  };
}

async function restockOrderTx(tx, orderRow) {
  if (!orderRow || orderRow.restocked) return;
  const items = await tx.queryAll("SELECT variant_id, qty FROM order_items WHERE order_id = ?", [orderRow.id]);
  for (const it of items) {
    await tx.execute("UPDATE product_variants SET stock = stock + ? WHERE id = ?", [it.qty, it.variant_id]);
  }
  await tx.execute("UPDATE orders SET restocked = 1, updated_at = ? WHERE id = ?", [
    new Date().toISOString(),
    orderRow.id
  ]);
}

async function createSession(userId, { userAgent = "", ip = "" } = {}) {
  const token = generateToken(32);
  const tokenHash = sha256(token);
  const csrfToken = generateToken(24);
  const now = new Date().toISOString();
  const expiresAt = Date.now() + SESSION_TTL_MS;

  await execute("DELETE FROM sessions WHERE expires_at < ?", [Date.now()]);
  await execute(
    `INSERT INTO sessions (token_hash, user_id, csrf_token, user_agent, ip, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [tokenHash, userId, csrfToken, String(userAgent).slice(0, 200), String(ip).slice(0, 64), now, expiresAt]
  );

  return { token, csrfToken, expiresAt };
}

async function getSessionFromToken(token) {
  if (!token) return null;
  const tokenHash = sha256(token);
  const row = await queryOne(
    `SELECT s.token_hash, s.csrf_token, s.expires_at,
            u.id, u.name, u.email, u.role, u.city, u.phone, u.created_at
     FROM sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ?`,
    [tokenHash]
  );
  if (!row) return null;
  if (Number(row.expires_at) < Date.now()) {
    await execute("DELETE FROM sessions WHERE token_hash = ?", [tokenHash]);
    return null;
  }
  return {
    tokenHash: row.token_hash,
    csrfToken: row.csrf_token,
    user: {
      id: Number(row.id),
      name: row.name,
      email: row.email,
      role: row.role,
      city: row.city,
      phone: row.phone,
      created_at: row.created_at
    }
  };
}

async function deleteSession(tokenHash) {
  if (!tokenHash) return;
  await execute("DELETE FROM sessions WHERE token_hash = ?", [tokenHash]);
}

async function deleteUserSessions(userId) {
  await execute("DELETE FROM sessions WHERE user_id = ?", [userId]);
}

async function logAudit(actor, action, target = "", details = "", ip = "") {
  try {
    await execute(
      `INSERT INTO audit_logs (actor_user_id, actor_email, action, target, details, ip, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        actor ? actor.id : null,
        actor ? actor.email : "system",
        String(action).slice(0, 80),
        String(target).slice(0, 120),
        String(details).slice(0, 500),
        String(ip).slice(0, 64),
        new Date().toISOString()
      ]
    );
  } catch {
    // Audit logging should never crash user-facing requests
  }
}

module.exports = {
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
};
