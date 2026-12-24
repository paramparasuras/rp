(() => {
  "use strict";

  const LS_CART_KEY = "sp_cart_v1";
  const LS_WISH_KEY = "sp_wish_v1";

  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));
  const inr = (n) => "₹" + Number(n || 0).toLocaleString("en-IN");
  const stars = (r) => "★★★★★".slice(0, Math.round(r)) + "☆☆☆☆☆".slice(0, 5 - Math.round(r));
  const esc = (s) =>
    String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  function loadJson(key, fallback) {
    try {
      const val = JSON.parse(localStorage.getItem(key) || "null");
      return val && typeof val === "object" ? val : fallback;
    } catch {
      return fallback;
    }
  }

  const state = {
    cfg: {
      brand: { name: "SURAS PARAMPARA", sub: "Pure Farm Heritage", announcement: "" },
      theme: { primary: "#E53927", accent: "#FFF001", terra: "#B92618", ink: "#231815", cream: "#FFFDF7" },
      shop: { freeShippingAbove: 999, shippingFee: 79, taxRate: 5 },
      hero: { kicker: "", title: "Ancient Grains,", em: "Stone-Ground Fresh!", sub: "" }
    },
    categories: [],
    concerns: [],
    coupons: [],
    products: [],
    reviews: [],
    cart: loadJson(LS_CART_KEY, {}),
    wishlist: Array.isArray(loadJson(LS_WISH_KEY, [])) ? loadJson(LS_WISH_KEY, []) : [],
    user: null,
    paymentProvider: "sandbox"
  };

  const ui = {
    filters: { cat: "", concern: "", q: "", sort: "featured" },
    coupon: null,
    slide: 0,
    slideTimer: null,
    currentProduct: null,
    authMode: "login",
    postLoginHash: null,
    myOrders: [],
    loadedOrder: null
  };

  const saveCart = () => { try { localStorage.setItem(LS_CART_KEY, JSON.stringify(state.cart)); } catch {} };
  const saveWish = () => { try { localStorage.setItem(LS_WISH_KEY, JSON.stringify(state.wishlist)); } catch {} };

  let toastTimer = null;
  function toast(msg, isErr = false) {
    const el = $("#toast");
    el.textContent = msg;
    el.className = "toast on" + (isErr ? " err" : "");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.className = ""; el.className = "toast"; }, 2800);
  }

  /* ---------------- Theme & Auth Chrome ---------------- */
  function applyThemeAndBrand() {
    const t = state.cfg.theme;
    const b = state.cfg.brand;
    const r = document.documentElement.style;
    r.setProperty("--green", t.primary);
    r.setProperty("--green-2", t.terra);
    r.setProperty("--terra", t.terra);
    r.setProperty("--gold", t.accent);
    r.setProperty("--orange", t.accent);
    r.setProperty("--ink", t.ink);
    r.setProperty("--cream", t.cream);

    document.title = `${b.name} — ${b.sub}`;
    $$(".brand-name").forEach((el) => { el.textContent = b.name; });
    $$(".brand-sub").forEach((el) => { el.textContent = b.sub; });
    const fbt = $("#footBrandTitle");
    if (fbt) fbt.textContent = b.name;
    const ann = $("#announce");
    if (ann) {
      const safe = esc(b.announcement || "");
      ann.innerHTML = `<span>${safe}</span><span>${safe}</span>`;
    }
  }

  function syncAuthChrome() {
    const isAdmin = Boolean(state.user && state.user.role === "admin");
    $("#navAdminBtn").classList.toggle("hide", !isAdmin);
    $("#drawerAdminLink").classList.toggle("hide", !isAdmin);

    const accBtn = $("#navAccountBtn");
    const menuAcc = $("#menuAccount");
    const menuAccLink = $("#menuAccountLink");
    const footLogin = $("#footLoginLink");
    if (state.user) {
      accBtn.setAttribute("href", "#/account");
      accBtn.setAttribute("title", `${state.user.name} (${state.user.role})`);
      menuAcc.textContent = `${state.user.name}${isAdmin ? " · Admin" : ""}`;
      menuAccLink.setAttribute("href", "#/account");
      footLogin.textContent = isAdmin ? "Admin Console" : "My Account";
      footLogin.setAttribute("href", isAdmin ? "#/admin" : "#/account");
    } else {
      accBtn.setAttribute("href", "#/login");
      accBtn.setAttribute("title", "Sign in / Register");
      menuAcc.textContent = "Sign in / Register";
      menuAccLink.setAttribute("href", "#/login");
      footLogin.textContent = "Account Login";
      footLogin.setAttribute("href", "#/login");
    }
  }

  async function refreshBootstrap() {
    const data = await window.SP_API.get("/api/bootstrap");
    state.cfg = data.cfg;
    state.categories = data.categories;
    state.concerns = data.concerns;
    state.coupons = data.coupons;
    state.products = data.products;
    state.reviews = data.reviews;
    state.user = data.user;
    state.paymentProvider = data.paymentProvider;
    window.SP_API.setCsrf(data.csrfToken);

    $("#navLinks").innerHTML = state.categories.slice(0, 6).map((c) => `<a href="#/shop/${esc(c.slug)}">${esc(c.name)}</a>`).join("");
    $("#catGrid").innerHTML = state.categories.map((c) => `<a href="#/shop/${esc(c.slug)}">${window.SP_CAT_ICON(c.icon)}<span>${esc(c.name)}</span></a>`).join("");
    $("#footCats").innerHTML = state.categories.map((c) => `<a href="#/shop/${esc(c.slug)}">${esc(c.name)}</a>`).join("");
    applyThemeAndBrand();
    syncAuthChrome();
  }

  /* ---------------- Cart Helpers ---------------- */
  const cartLines = () => Object.values(state.cart).filter((l) => l && l.qty > 0);
  const cartCount = () => cartLines().reduce((n, l) => n + l.qty, 0);
  const subtotal = () => cartLines().reduce((n, l) => n + Number(l.price) * l.qty, 0);
  const freeAbove = () => Number(state.cfg.shop.freeShippingAbove || 999);
  const shipFee = () => Number(state.cfg.shop.shippingFee || 79);
  const taxRate = () => Number(state.cfg.shop.taxRate || 5);

  function discountValue() {
    if (!ui.coupon) return 0;
    const sub = subtotal();
    return ui.coupon.type === "pct"
      ? Math.round((sub * ui.coupon.value) / 100)
      : Math.min(ui.coupon.value, sub);
  }
  function perProductShipping() {
    const lines = cartLines();
    const byProdSub = new Map();
    for (const l of lines) {
      byProdSub.set(l.productId, (byProdSub.get(l.productId) || 0) + Number(l.price) * l.qty);
    }
    const seen = new Set();
    let total = 0;
    const breakdown = [];
    for (const l of lines) {
      if (seen.has(l.productId)) continue;
      seen.add(l.productId);
      const p = state.products.find((x) => x.id === l.productId);
      if (!p) continue;
      const baseFee = Math.max(0, Number(p.shippingFee ?? 0));
      const freeThreshold = Math.max(0, Number(p.freeShippingAbove ?? 0));
      const pSub = byProdSub.get(l.productId) || 0;
      const fee = baseFee === 0 || (freeThreshold > 0 && pSub >= freeThreshold) ? 0 : baseFee;
      total += fee;
      breakdown.push({ productId: p.id, name: p.name, fee, freeThreshold, delivery: p.deliveryEstimate || "2–5 days" });
    }
    return { total, breakdown };
  }
  const shippingValue = () => perProductShipping().total;
  const totalValue = () => Math.max(0, subtotal() - discountValue() + shippingValue());
  const taxValue = () => Math.round(((subtotal() - discountValue()) * taxRate()) / (100 + taxRate()));

  function syncBadges() {
    const c = $("#cartCount");
    const w = $("#wishCount");
    const n = cartCount();
    c.textContent = n;
    c.style.display = n ? "grid" : "none";
    w.textContent = state.wishlist.length;
    w.style.display = state.wishlist.length ? "grid" : "none";
  }

  function packArt(product, labelOverride) {
    if (product && product.image && /^(\/|https?:\/\/)/.test(product.image)) {
      return `<div class="pack"><img class="photo" src="${esc(product.image)}" alt="${esc(product.name)}" loading="lazy" /></div>`;
    }
    return `<div class="pack">${window.SP_PACK_SVG(product, labelOverride)}</div>`;
  }

  /* ---------------- Drawers & Sheets ---------------- */
  function openDrawer(id) {
    $("#" + id).classList.add("on");
    $("#overlay").classList.add("on");
    document.body.style.overflow = "hidden";
  }

  function closeAll() {
    $$(".drawer, .sheet").forEach((el) => el.classList.remove("on"));
    $("#overlay").classList.remove("on");
    document.body.style.overflow = "";
  }

  function addToCart(product, variantId, qty = 1, shouldOpenDrawer = true) {
    const v = product.variants.find((x) => String(x.id) === String(variantId)) || product.variants[0];
    if (!v || Number(v.stock) <= 0) {
      toast("That pack size is currently out of stock.", true);
      return;
    }
    const key = String(v.id);
    const existing = state.cart[key] || {
      variantId: v.id,
      productId: product.id,
      slug: product.slug,
      name: product.name,
      label: v.label,
      price: Number(v.price),
      mrp: Number(v.mrp),
      qty: 0
    };
    existing.qty = Math.min(20, existing.qty + qty);
    existing.price = Number(v.price);
    existing.mrp = Number(v.mrp);
    existing.label = v.label;
    state.cart[key] = existing;
    saveCart();
    syncBadges();
    renderCartDrawer();
    toast(`${product.name} (${v.label}) added to basket`);
    if (shouldOpenDrawer) openDrawer("cartDrawer");
  }

  function setCartQty(variantKey, qty) {
    if (!state.cart[variantKey]) return;
    if (qty <= 0) delete state.cart[variantKey];
    else state.cart[variantKey].qty = Math.min(20, qty);
    saveCart();
    syncBadges();
    renderCartDrawer();
    const { path } = parseRoute();
    if (path === "/cart" || path === "/checkout") render();
  }

  function toggleWish(productId) {
    const id = Number(productId);
    const idx = state.wishlist.indexOf(id);
    if (idx >= 0) {
      state.wishlist.splice(idx, 1);
      toast("Removed from wishlist");
    } else {
      state.wishlist.push(id);
      toast("Saved to wishlist");
    }
    saveWish();
    syncBadges();
    render();
  }

  /* ---------------- Shared Product Card ---------------- */
  function productCard(p) {
    const wished = state.wishlist.includes(p.id);
    const badgeCls = p.badge === "Sale" ? "sale" : p.badge === "New Launch" ? "new" : "";
    const badgeHtml = p.badge ? `<span class="badge ${badgeCls}">${esc(p.badge)}</span>` : "";
    const opts = p.variants
      .map((v, i) => `<option value="${v.id}" data-price="${v.price}" data-mrp="${v.mrp}" ${i === 0 ? "selected" : ""}>${esc(v.label)}${v.stock <= 0 ? " — sold out" : ""}</option>`)
      .join("");
    const def = p.variants[0] || { price: 0, mrp: 0, stock: 0 };

    return `<article class="card" data-product="${p.id}">
      ${badgeHtml}
      <button type="button" class="wish ${wished ? "on" : ""}" data-wish="${p.id}" aria-label="Save ${esc(p.name)}">${wished ? "♥" : "♡"}</button>
      <a href="#/p/${esc(p.slug)}">${packArt(p)}</a>
      <div class="card-body">
        <h3><a href="#/p/${esc(p.slug)}">${esc(p.name)}</a></h3>
        <div class="tag">${esc(p.tagline || "")}</div>
        <div class="rate">${p.reviews ? `<span class="stars">${stars(p.rating)}</span> ${p.rating} (${p.reviews})` : '<span class="muted">No reviews yet</span>'}</div>
        <div class="price">
          <b class="p-price">${inr(def.price)}</b>
          ${def.mrp > def.price ? `<s class="p-mrp">${inr(def.mrp)}</s>` : `<s class="p-mrp"></s>`}
          <span class="off">${p.off ? `${p.off}% off` : ""}</span>
        </div>
        <select class="variant" data-var-select="${p.id}" aria-label="Pack size">${opts}</select>
        <button type="button" class="add-btn" data-add="${p.id}" ${def.stock <= 0 ? "disabled" : ""}>${def.stock <= 0 ? "Sold out" : "Add to cart"}</button>
      </div>
    </article>`;
  }

  /* ---------------- Routing ---------------- */
  function parseRoute() {
    const raw = location.hash.replace(/^#/, "") || "/";
    const [path, qs] = raw.split("?");
    return { path: path || "/", params: new URLSearchParams(qs || "") };
  }

  function shopHash(over = {}) {
    const f = { ...ui.filters, ...over };
    const qs = new URLSearchParams();
    if (f.cat) qs.set("cat", f.cat);
    if (f.concern) qs.set("concern", f.concern);
    if (f.q) qs.set("q", f.q);
    if (f.sort && f.sort !== "featured") qs.set("sort", f.sort);
    const s = qs.toString();
    return "#/shop" + (s ? "?" + s : "");
  }

  function goShop(over) {
    const target = shopHash(over);
    if (location.hash === target) render();
    else location.hash = target;
  }

  function markNav(path) {
    $$(".bottomnav a").forEach((a) => {
      a.classList.toggle("on", a.dataset.nav === path || (path.startsWith("/p/") && a.dataset.nav === "/shop"));
    });
    $$("#navLinks a").forEach((a) => {
      a.classList.toggle("on", a.getAttribute("href") === "#" + path);
    });
  }

  /* ---------------- Views ---------------- */
  function viewHome() {
    const all = state.products;
    const trending = all.filter((p) => p.badge === "Trending").slice(0, 4);
    const newLaunches = all.filter((p) => p.badge === "New Launch").slice(0, 4);
    const spices = all.filter((p) => p.category === "spices" || p.category === "immunity").slice(0, 4);
    const spotlight = all.find((p) => p.slug === "a2-desi-cow-ghee") || all[0];

    const pickTabs = [
      { label: "Most Loved", cls: "", items: trending.length ? trending : all.slice(0, 4) },
      { label: "New Launches", cls: "terra", items: newLaunches.length ? newLaunches : all.slice(4, 8) },
      { label: "Spices & Immunity", cls: "gold", items: spices }
    ];

    const slides = window.SP_SLIDES.map((s, i) => {
      const heroItems = (s.sampleSlugs || []).map((sl) => all.find((p) => p.slug === sl)).filter(Boolean);
      const copy = i === 0
        ? { ...s, kicker: state.cfg.hero.kicker || s.kicker, title: `${esc(state.cfg.hero.title)} <em>${esc(state.cfg.hero.em)}</em>`, sub: state.cfg.hero.sub || s.sub }
        : s;
      return `<div class="slide ${i === ui.slide ? "on" : ""}" data-slide="${i}">
        <div class="wrap slide-inner">
          <div>
            <div class="row" style="margin:0 0 10px">${s.pills.map((x, j) => `<span class="pill ${j ? "dark" : ""}">${esc(x)}</span>`).join("")}</div>
            <div class="kicker">${esc(copy.kicker)}</div>
            <h1>${copy.title}</h1>
            <p>${esc(copy.sub)}</p>
            <div class="row">
              <a class="btn btn-primary" href="${s.cta.href}">${esc(s.cta.label)}</a>
              <a class="btn btn-ghost" href="#/shop">Shop all products</a>
            </div>
          </div>
          <div class="hero-packs">
            ${heroItems.map((p) => `<a href="#/p/${esc(p.slug)}">${packArt(p)}</a>`).join("")}
          </div>
        </div>
      </div>`;
    }).join("");

    return `
    <div class="hero" id="hero" style="background:${window.SP_SLIDES[ui.slide].bg}">
      ${slides}
      <div class="hero-dots">
        ${window.SP_SLIDES.map((_, i) => `<button type="button" data-dot="${i}" class="${i === ui.slide ? "on" : ""}" aria-label="Slide ${i + 1}"></button>`).join("")}
      </div>
    </div>

    <div class="press">
      <div class="press-inner">
        <span>Suras Parampara</span><span>Small-Batch Stone Ground</span><span>Wooden Bilona Method</span><span>HMAC-Verified Checkout</span><span>Zero Refined Oils</span>
        <span>Suras Parampara</span><span>Small-Batch Stone Ground</span><span>Wooden Bilona Method</span><span>HMAC-Verified Checkout</span><span>Zero Refined Oils</span>
      </div>
    </div>

    <section>
      <div class="wrap">
        <div class="sec-head center"><h2>Top Picks For You</h2></div>
        <div class="tabs" id="picksTabs">
          ${pickTabs.map((t, i) => `<button type="button" class="tab ${t.cls} ${i === 0 ? "on" : ""}" data-pick="${i}">${esc(t.label)}</button>`).join("")}
        </div>
        ${pickTabs.map((t, i) => `<div class="grid" data-pickset="${i}" style="${i ? "display:none" : ""}">${t.items.map(productCard).join("")}</div>`).join("")}
        <div class="center" style="margin-top:20px"><a class="viewall" href="#/shop">View all ${all.length} products →</a></div>
      </div>
    </section>

    <div class="trust">
      <div class="wrap trust-grid">
        <div class="trust-item"><span class="seal">BATCH<br>LAB<br>TESTED</span><div><b>Transparent lab batches</b><span>Every batch carries origin notes, processing method, and clean-label ingredients.</span></div></div>
        <div class="trust-item"><span class="seal">STONE<br>GROUND</span><div><b>Low-heat craft</b><span>Cool stone chakkis and wooden ghanis preserve natural aroma, fiber, and micronutrients.</span></div></div>
        <div class="trust-item"><span class="seal">SECURE<br>PAY<br>GATEWAY</span><div><b>Verified &amp; protected</b><span>Unified scrypt authentication, CSRF defense, server-side pricing, and HMAC payment checks.</span></div></div>
      </div>
    </div>

    <section>
      <div class="wrap">
        <div class="sec-head center"><h2>Shop By Concern</h2></div>
        <div class="tabs" id="concernTabs">
          ${state.concerns.map((c, i) => `<button type="button" class="tab ${i === 0 ? "on" : ""}" data-concern-tab="${i}">${esc(c.name)}</button>`).join("")}
        </div>
        ${state.concerns.map((c, i) => {
          const items = all.filter((p) => (p.concerns || []).includes(c.slug)).slice(0, 4);
          return `<div class="grid" data-concern-set="${i}" style="${i ? "display:none" : ""}">${items.map(productCard).join("")}</div>`;
        }).join("")}
      </div>
    </section>

    ${spotlight ? `<section style="padding-top:0">
      <div class="wrap">
        <div class="spot">
          <a href="#/p/${esc(spotlight.slug)}">${packArt(spotlight)}</a>
          <div class="spot-copy">
            <div class="eyebrow">Spotlight Harvest</div>
            <h2>${esc(spotlight.name)}</h2>
            <p class="muted">${esc(spotlight.description)}</p>
            <div class="price"><b>${inr(spotlight.price)}</b> <s>${inr(spotlight.mrp)}</s> ${spotlight.off ? `<span class="off">${spotlight.off}% off</span>` : ""}</div>
            <div style="margin-top:8px"><a class="btn btn-primary" href="#/p/${esc(spotlight.slug)}">Explore product</a></div>
          </div>
        </div>
      </div>
    </section>` : ""}

    <section style="padding-top:0">
      <div class="wrap">
        <div class="sec-head"><div><h2>Customer Reviews</h2><p>Submitted by signed-in shoppers and persisted in SQLite.</p></div></div>
        ${state.reviews.length
          ? `<div class="tgrid">${state.reviews.slice(0, 3).map((r) => `
            <div class="tcard">
              <div class="stars" style="margin-bottom:8px">${stars(r.rating)}</div>
              <p>“${esc(r.body)}”</p>
              <div class="who"><span class="avatar">${esc((r.name || "?")[0])}</span><div><b>${esc(r.name)}</b><span>${esc(r.city || "India")} · ${esc(r.product)}</span></div></div>
            </div>`).join("")}</div>`
          : `<div class="tcard center" style="padding:28px"><div class="stars" style="color:#d8cfc3;font-size:20px">☆☆☆☆☆</div><p style="margin:6px 0 0"><strong>No reviews yet.</strong> Sign in and open any product page to post the first review.</p></div>`}
      </div>
    </section>

    <section style="padding-top:0">
      <div class="wrap">
        <div class="farmers">
          <div class="eyebrow" style="color:var(--gold)">Suras Parampara · Soil to Kitchen</div>
          <h2>Honest ingredients, traditional methods, modern security</h2>
          <p>Built from the ground up with SQLite persistence, scrypt password hashing, unified role-based login, authoritative server-side pricing, CSRF/CSP hardening, and a signed payment gateway.</p>
          <a class="btn btn-yellow" href="#/shop">Browse All Collections</a>
        </div>
      </div>
    </section>

    <section style="padding-top:0">
      <div class="wrap">
        <div class="news">
          <div class="eyebrow">Seasonal Harvest Notes</div>
          <h2>Subscribe for fresh lots &amp; pantry guides</h2>
          <p class="muted" style="font-size:13px">Stay updated on new Bilona &amp; Khapli harvest releases.</p>
          <form id="newsForm">
            <input type="email" placeholder="you@example.com" required aria-label="Email address" />
            <button type="submit" class="btn btn-primary">Join</button>
          </form>
        </div>
      </div>
    </section>`;
  }

  function viewShop() {
    const f = ui.filters;
    const q = f.q.trim().toLowerCase();
    let list = state.products.filter((p) => {
      if (f.cat && p.category !== f.cat) return false;
      if (f.concern && !(p.concerns || []).includes(f.concern)) return false;
      if (q && !(p.name + " " + p.tagline + " " + p.categoryName + " " + (p.description || "")).toLowerCase().includes(q)) return false;
      return true;
    });

    const sorters = {
      featured: (a, b) => (b.badge ? 1 : 0) - (a.badge ? 1 : 0) || a.id - b.id,
      "price-asc": (a, b) => a.price - b.price,
      "price-desc": (a, b) => b.price - a.price,
      discount: (a, b) => b.off - a.off,
      rating: (a, b) => b.rating - a.rating || b.reviews - a.reviews,
      newest: (a, b) => b.id - a.id
    };
    list.sort(sorters[f.sort] || sorters.featured);

    const activeCat = state.categories.find((c) => c.slug === f.cat);
    const title = f.q ? `Results for “${esc(f.q)}”` : activeCat ? activeCat.name : "All Organic Products";

    return `<div class="wrap">
      <div class="shop-head">
        <div>
          <div class="muted" style="font-size:12.5px"><a href="#/">Home</a> / <a href="#/shop">Collections</a>${activeCat ? ` / ${esc(activeCat.name)}` : ""}</div>
          <h1>${title}</h1>
          <div class="muted" style="font-size:13px">${list.length} product${list.length === 1 ? "" : "s"} · Shipping &amp; delivery shown per product</div>
        </div>
        <select id="shopSortSelect" aria-label="Sort products">
          ${[["featured", "Featured"], ["price-asc", "Price: low to high"], ["price-desc", "Price: high to low"], ["discount", "Biggest saving"], ["rating", "Top rated"], ["newest", "Newest"]]
            .map(([v, l]) => `<option value="${v}" ${f.sort === v ? "selected" : ""}>${l}</option>`).join("")}
        </select>
      </div>
      <div class="toolbar">
        <button type="button" id="openFilterSheetBtn">Filters</button>
        <button type="button" id="openSortSheetBtn">Sort</button>
      </div>
      <div class="shop-layout">
        <aside class="sidebar">
          <h4>Categories</h4>
          <ul>
            <li><a href="${shopHash({ cat: "", concern: "" })}" class="${!f.cat ? "on" : ""}">All products <span>${state.products.length}</span></a></li>
            ${state.categories.map((c) => {
              const cnt = state.products.filter((p) => p.category === c.slug).length;
              return `<li><a href="${shopHash({ cat: c.slug, concern: "" })}" class="${f.cat === c.slug ? "on" : ""}">${esc(c.name)} <span>${cnt}</span></a></li>`;
            }).join("")}
          </ul>
          <h4>Shop by Concern</h4>
          <ul>
            ${state.concerns.map((c) => `<li><a href="${shopHash({ concern: c.slug, cat: "" })}" class="${f.concern === c.slug ? "on" : ""}">${esc(c.name)}</a></li>`).join("")}
          </ul>
        </aside>
        <div>
          ${(f.cat || f.concern || f.q) ? `<div class="chips">
            ${f.cat ? `<button type="button" class="chip" data-clear-filter="cat">${esc(activeCat ? activeCat.name : f.cat)} ×</button>` : ""}
            ${f.concern ? `<button type="button" class="chip" data-clear-filter="concern">${esc((state.concerns.find((c) => c.slug === f.concern) || {}).name || f.concern)} ×</button>` : ""}
            ${f.q ? `<button type="button" class="chip" data-clear-filter="q">“${esc(f.q)}” ×</button>` : ""}
          </div>` : ""}
          ${list.length
            ? `<div class="grid">${list.map(productCard).join("")}</div>`
            : `<div class="empty"><h2>Nothing matched those filters</h2><p>Try searching “ghee”, “khapli”, “honey”, or clearing filters.</p><a class="btn btn-primary" href="#/shop">View all products</a></div>`}
        </div>
      </div>
    </div>`;
  }

  function viewProduct(slug) {
    const p = state.products.find((x) => x.slug === slug);
    if (!p) return `<div class="wrap empty"><h1>Product not found</h1><a class="btn btn-primary" href="#/shop">Back to shop</a></div>`;
    ui.currentProduct = p;
    const def = p.variants[0];
    const wished = state.wishlist.includes(p.id);
    const revs = state.reviews.filter((r) => r.slug === p.slug);
    const related = state.products.filter((x) => x.category === p.category && x.id !== p.id).slice(0, 4);
    const thumbLabels = [def.label, "BATCH", "PURE", "PACK"];

    return `<div class="wrap">
      <div class="muted" style="font-size:12.5px;padding-top:16px">
        <a href="#/">Home</a> / <a href="#/shop/${esc(p.category)}">${esc(p.categoryName)}</a> / ${esc(p.name)}
      </div>
      <div class="pdp">
        <div class="gallery">
          <div id="pdpMainArt">${packArt(p, def.label)}</div>
          <div class="thumbs">
            ${thumbLabels.map((lbl, i) => `<div class="thumb-item ${i === 0 ? "on" : ""}" data-thumb-label="${esc(lbl)}">${packArt(p, lbl)}</div>`).join("")}
          </div>
        </div>
        <div>
          ${p.badge ? `<span class="badge" style="position:static;display:inline-block;border-radius:999px;padding:4px 12px;margin-bottom:6px">${esc(p.badge)}</span>` : ""}
          <h1>${esc(p.name)}</h1>
          <div class="rate">${revs.length ? `<span class="stars">${stars(p.rating)}</span> ${p.rating} · ${revs.length} review${revs.length === 1 ? "" : "s"}` : '<span class="muted">No reviews yet — be the first</span>'}</div>
          <div class="price" style="margin:10px 0 4px">
            <b id="pdpPrice">${inr(def.price)}</b>
            <s id="pdpMrp">${def.mrp > def.price ? inr(def.mrp) : ""}</s>
            <span class="save-tag" id="pdpSave">${def.mrp > def.price ? `Save ${inr(def.mrp - def.price)}` : ""}</span>
          </div>
          <div class="muted" style="font-size:12.5px">Inclusive of ${taxRate()}% GST · ${Number(p.shippingFee) === 0 ? "Free shipping on this product" : `Shipping ${inr(p.shippingFee)}${Number(p.freeShippingAbove) > 0 ? ` (Free above ${inr(p.freeShippingAbove)})` : ""}`}</div>
          <p style="margin:14px 0 0;color:var(--ink-soft)">${esc(p.description)}</p>

          <div class="variant-pick" id="variantPick">
            ${p.variants.map((v, i) => `<button type="button" class="${i === 0 ? "on" : ""}" data-pdp-var="${v.id}" data-price="${v.price}" data-mrp="${v.mrp}" data-label="${esc(v.label)}" ${v.stock <= 0 ? "disabled" : ""}>${esc(v.label)}${v.stock <= 0 ? " · sold out" : ""}</button>`).join("")}
          </div>

          <div class="buy-row">
            <div class="qty">
              <button type="button" id="pdpQtyDec" aria-label="Decrease">−</button>
              <span id="pdpQtyVal">1</span>
              <button type="button" id="pdpQtyInc" aria-label="Increase">+</button>
            </div>
            <button type="button" class="btn btn-primary" id="pdpAddBtn">Add to basket</button>
            <button type="button" class="btn btn-terra" id="pdpBuyBtn">Buy now</button>
          </div>
          <button type="button" class="btn btn-ghost btn-block" data-wish="${p.id}">${wished ? "♥ Saved in wishlist" : "♡ Save to wishlist"}</button>

          <div class="assure">
            <div><span>✓</span><span>Small-batch crafted with transparent farm origin</span></div>
            <div><span>✓</span><span>Estimated delivery: <strong>${esc(p.deliveryEstimate || "2–5 days")}</strong> · ${Number(p.shippingFee) === 0 ? "Free shipping" : `Shipping ${inr(p.shippingFee)}`}</span></div>
            ${p.packageEmail ? `<div><span>✉</span><span>Package &amp; batch inquiries: <strong>${esc(p.packageEmail)}</strong></span></div>` : ""}
            <div><span>✓</span><span>Protected checkout with UPI, Cards, NetBanking, Wallets &amp; COD</span></div>
          </div>

          <div class="ptabs">
            <div class="ptab-btns">
              <button type="button" class="on" data-ptab="why">Why it stands out</button>
              <button type="button" data-ptab="use">How to use</button>
              <button type="button" data-ptab="keep">Storage &amp; Ingredients</button>
              <button type="button" data-ptab="rev">Reviews (${revs.length})</button>
            </div>
            <div class="ptab" id="ptab-why"><ul>${(p.notes || []).map((n) => `<li>${esc(n)}</li>`).join("")}</ul></div>
            <div class="ptab" id="ptab-use" style="display:none"><p>${esc(p.usage)}</p></div>
            <div class="ptab" id="ptab-keep" style="display:none"><p><strong>Storage:</strong> ${esc(p.storage)}</p><p><strong>Ingredients:</strong> ${esc(p.ingredients)}</p>${p.packageEmail ? `<p><strong>Package Contact Email:</strong> ${esc(p.packageEmail)}</p>` : ""}</div>
            <div class="ptab" id="ptab-rev" style="display:none">
              ${revs.map((r) => `<div class="rev">
                <div class="rev-top"><span class="stars">${stars(r.rating)}</span>${r.verified_purchase ? '<span class="rev-verified">Verified Purchase</span>' : ""}</div>
                <p style="margin:6px 0 3px">${esc(r.body)}</p>
                <div class="muted" style="font-size:12px">${esc(r.name)}${r.city ? ` · ${esc(r.city)}` : ""} · ${new Date(r.created_at).toLocaleDateString("en-IN")}</div>
              </div>`).join("") || '<p class="muted">No reviews yet. Share a review below.</p>'}
              ${state.user ? `<form class="rev-form" id="reviewForm" data-slug="${esc(p.slug)}">
                <h4 style="margin-bottom:4px">Write a review</h4>
                <div class="rev-stars" id="revStars">${[1, 2, 3, 4, 5].map((n) => `<button type="button" class="rstar" data-r="${n}">★</button>`).join("")}</div>
                <input type="hidden" id="revRating" value="0" />
                <div class="field"><label for="revCity">City (optional)</label><input id="revCity" value="${esc(state.user.city || "")}" /></div>
                <div class="field" style="margin-top:8px"><label for="revBody">Review</label><textarea id="revBody" rows="3" placeholder="Share taste, aroma, and usage notes…" required></textarea></div>
                <div class="err" id="revErr"></div>
                <button type="submit" class="btn btn-primary" style="margin-top:6px">Post review</button>
              </form>` : `<div class="notice" style="margin-top:14px">Please <a class="link" href="#/login">sign in</a> to post a review.</div>`}
            </div>
          </div>
        </div>
      </div>
      ${related.length ? `<section style="padding-top:0"><div class="sec-head"><h2>Pairs Well With</h2></div><div class="grid">${related.map(productCard).join("")}</div></section>` : ""}
    </div>`;
  }

  function renderCartDrawer() {
    const lines = cartLines();
    const body = $("#cartBody");
    const foot = $("#cartFoot");
    if (!lines.length) {
      body.innerHTML = `<div class="empty"><p style="font-family:var(--serif);font-size:19px;color:var(--green)">Your basket is empty</p><p>Start with A2 Bilona Ghee or Khapli Wheat Atta.</p><a class="btn btn-primary" href="#/shop">Shop all products</a></div>`;
      foot.innerHTML = "";
      return;
    }
    body.innerHTML = lines.map((l) => {
      const p = state.products.find((x) => x.id === l.productId);
      return `<div class="line-item">
        <a href="#/p/${esc(l.slug)}">${p ? packArt(p, l.label) : ""}</a>
        <div>
          <h4><a href="#/p/${esc(l.slug)}">${esc(l.name)}</a></h4>
          <div class="meta">${esc(l.label)} · ${inr(l.price)}</div>
          <div class="qty">
            <button type="button" data-cstep="${esc(l.variantId)}:-1" aria-label="Decrease">−</button>
            <span>${l.qty}</span>
            <button type="button" data-cstep="${esc(l.variantId)}:1" aria-label="Increase">+</button>
          </div>
        </div>
        <div style="text-align:right"><b>${inr(l.price * l.qty)}</b><br><button type="button" class="rm" data-cremove="${esc(l.variantId)}">Remove</button></div>
      </div>`;
    }).join("");

    const ship = perProductShipping();
    foot.innerHTML = `
      <div class="sum-row"><span>Subtotal (${cartCount()} items)</span><b>${inr(subtotal())}</b></div>
      <div class="sum-row" style="font-size:12px"><span>Shipping (per product)</span><b>${ship.total ? inr(ship.total) : "Free"}</b></div>
      <a class="btn btn-primary btn-block" style="margin-top:10px" href="#/checkout">Checkout · ${inr(totalValue())}</a>
      <a class="btn btn-ghost btn-block" style="margin-top:6px" href="#/cart">View full basket</a>`;
  }

  function viewCart() {
    const lines = cartLines();
    if (!lines.length) {
      return `<div class="wrap empty" style="padding:72px 16px"><h1>Your basket is empty</h1><p>Add farm-direct staples to see your summary.</p><a class="btn btn-primary" href="#/shop">Shop all products</a></div>`;
    }
    const shipInfo = perProductShipping();
    return `<div class="wrap">
      <div class="shop-head"><div><div class="muted" style="font-size:12.5px"><a href="#/">Home</a> / Basket</div><h1>Your Basket</h1></div></div>
      <div class="cart-layout">
        <div>
          ${lines.map((l) => {
            const p = state.products.find((x) => x.id === l.productId);
            const ps = shipInfo.breakdown.find((x) => x.productId === l.productId);
            return `<div class="line-item">
              <a href="#/p/${esc(l.slug)}">${p ? packArt(p, l.label) : ""}</a>
              <div>
                <h4><a href="#/p/${esc(l.slug)}">${esc(l.name)}</a></h4>
                <div class="meta">${esc(l.label)} · ${inr(l.price)} each · ${ps ? (ps.fee ? `Shipping ${inr(ps.fee)}` : "Free shipping") : ""}</div>
                <div class="qty">
                  <button type="button" data-cstep="${esc(l.variantId)}:-1">−</button>
                  <span>${l.qty}</span>
                  <button type="button" data-cstep="${esc(l.variantId)}:1">+</button>
                </div>
              </div>
              <div style="text-align:right"><b>${inr(l.price * l.qty)}</b><br><button type="button" class="rm" data-cremove="${esc(l.variantId)}">Remove</button></div>
            </div>`;
          }).join("")}
          <a class="btn btn-ghost" style="margin-top:16px" href="#/shop">← Continue shopping</a>
        </div>
        <div class="summary">
          <h3 style="margin-bottom:10px">Order summary</h3>
          <div class="sum-row"><span>Subtotal</span><b>${inr(subtotal())}</b></div>
          ${ui.coupon ? `<div class="sum-row"><span>Coupon (${esc(ui.coupon.code)})</span><b>− ${inr(discountValue())}</b></div>` : ""}
          <div class="sum-row"><span>Shipping</span><b>${shippingValue() ? inr(shippingValue()) : "Free"}</b></div>
          <div class="sum-row"><span>Includes GST (${taxRate()}%)</span><b>${inr(taxValue())}</b></div>
          <div class="coupon">
            <input id="couponIn" placeholder="Coupon code" value="${ui.coupon ? esc(ui.coupon.code) : ""}" />
            <button type="button" id="applyCouponBtn">Apply</button>
          </div>
          <div class="sum-total"><span>Total</span><span>${inr(totalValue())}</span></div>
          <a class="btn btn-primary btn-block" style="margin-top:14px" href="#/checkout">Proceed to secure checkout</a>
          <p class="muted" style="font-size:11.5px;margin:10px 0 0">Try: <code>KHAPLI12</code>, <code>FIRST200</code> (₹1,499+), <code>HARVEST10</code> (₹2,000+)</p>
        </div>
      </div>
    </div>`;
  }

  /* ---------------- Unified User & Admin Login Page ---------------- */
  function viewLogin() {
    if (state.user) {
      const dest = ui.postLoginHash || (state.user.role === "admin" ? "#/admin" : "#/account");
      ui.postLoginHash = null;
      location.hash = dest;
      return `<div class="spin"></div>`;
    }
    const isReg = ui.authMode === "register";
    return `<div class="auth-wrap">
      <div class="auth-card">
        <div class="auth-head">
          <img src="/assets/logo.jpg" alt="Suras Parampara" class="auth-logo" />
          <h2 style="color:var(--green)">${isReg ? "Create Account" : "Welcome Back"}</h2>
          <p class="muted" style="font-size:13px;margin:6px 0 0">Single secure sign-in for customers &amp; store administrators.</p>
        </div>
        <div class="auth-tabs">
          <button type="button" class="${!isReg ? "on" : ""}" data-authmode="login">Sign In</button>
          <button type="button" class="${isReg ? "on" : ""}" data-authmode="register">Create Account</button>
        </div>
        <form id="authForm" novalidate>
          ${isReg ? `<div class="field" style="margin-bottom:10px">
            <label for="au-name">Full Name</label>
            <input id="au-name" autocomplete="name" required placeholder="Your full name" />
          </div>` : ""}
          <div class="field" style="margin-bottom:10px">
            <label for="au-email">Email Address</label>
            <input id="au-email" type="email" autocomplete="email" required placeholder="you@example.com" />
          </div>
          <div class="field" style="margin-bottom:6px">
            <label for="au-password">Password</label>
            <div class="pw-wrap">
              <input id="au-password" type="password" autocomplete="${isReg ? "new-password" : "current-password"}" required placeholder="${isReg ? "Min 8 chars, letter + number" : "Enter your password"}" />
              <button type="button" class="pw-toggle" id="pwToggleBtn">Show</button>
            </div>
            ${isReg ? `<div class="pw-meter"><i id="pwMeterBar"></i></div><small class="muted" style="font-size:11.5px">Use at least 8 characters with letters and numbers.</small>` : ""}
          </div>
          ${isReg ? `<div class="form-grid" style="margin-top:8px;margin-bottom:6px">
            <div class="field"><label for="au-city">City</label><input id="au-city" placeholder="Pune" /></div>
            <div class="field"><label for="au-phone">Mobile (optional)</label><input id="au-phone" placeholder="9876543210" maxlength="10" /></div>
          </div>` : ""}
          <div class="err" id="authErr" style="margin:6px 0"></div>
          <button type="submit" class="btn btn-primary btn-block" id="authSubmitBtn">${isReg ? "Create Customer Account" : "Sign In Securely"}</button>
        </form>
      </div>
    </div>`;
  }

  function viewCheckout() {
    const lines = cartLines();
    if (!lines.length) {
      return `<div class="wrap empty" style="padding:72px 16px"><h1>Nothing to check out</h1><a class="btn btn-primary" href="#/shop">Browse products</a></div>`;
    }
    if (!state.user) {
      ui.postLoginHash = "#/checkout";
      return `<div class="auth-wrap">
        <div class="auth-card" style="text-align:center">
          <img src="/assets/logo.jpg" alt="Suras Parampara" class="auth-logo" />
          <h2 style="color:var(--green)">Sign in to Checkout</h2>
          <p class="muted" style="font-size:13.5px;margin:8px 0 18px">Sign in or create an account so your order, payment receipt, and GST invoice are securely linked to you.</p>
          <a class="btn btn-primary btn-block" href="#/login">Sign In / Register</a>
        </div>
      </div>`;
    }

    return `<div class="wrap">
      <div class="shop-head"><div><div class="muted" style="font-size:12.5px"><a href="#/cart">Basket</a> / Secure Checkout</div><h1>Delivery &amp; Payment</h1></div></div>
      <div class="notice ok"><strong>Server-Verified Checkout:</strong> Final prices, coupons, GST, and inventory are recalculated and locked on the server inside an atomic SQLite transaction.</div>
      <div class="cart-layout">
        <form id="checkoutForm" novalidate>
          <h3 style="margin-bottom:12px">Delivery details</h3>
          <div class="form-grid">
            <div class="field"><label for="co-name">Full Name</label><input id="co-name" value="${esc(state.user.name || "")}" /><span class="err" id="e-name"></span></div>
            <div class="field"><label for="co-phone">Mobile Number (10 digits)</label><input id="co-phone" maxlength="10" value="${esc(state.user.phone || "")}" placeholder="9876543210" /><span class="err" id="e-phone"></span></div>
            <div class="field full"><label for="co-address">Street / Flat / Landmark</label><input id="co-address" placeholder="12 MG Road, Near Central Park" /><span class="err" id="e-address"></span></div>
            <div class="field"><label for="co-city">City</label><input id="co-city" value="${esc(state.user.city || "")}" placeholder="Pune" /><span class="err" id="e-city"></span></div>
            <div class="field"><label for="co-pincode">PIN code (6 digits)</label><input id="co-pincode" maxlength="6" placeholder="411001" /><span class="err" id="e-pincode"></span></div>
            <div class="field full"><label for="co-state">State</label>
              <select id="co-state">${["Maharashtra", "Karnataka", "Delhi", "Gujarat", "Tamil Nadu", "Telangana", "West Bengal", "Rajasthan", "Other"].map((st) => `<option>${st}</option>`).join("")}</select>
            </div>
          </div>

          <h3 style="margin:22px 0 8px">Payment Method</h3>
          <div class="pay-methods">
            <label class="pay-opt on" data-pm="online">
              <input type="radio" name="payMethod" value="online" checked />
              <div>
                <b>Pay Online — UPI, Card, NetBanking, Wallet</b>
                <span>Secured with HMAC-SHA256 signature verification (${esc(state.paymentProvider.toUpperCase())} mode).</span>
              </div>
            </label>
            <label class="pay-opt" data-pm="cod">
              <input type="radio" name="payMethod" value="cod" />
              <div>
                <b>Cash on Delivery (COD)</b>
                <span>Pay with cash or UPI when your order arrives.</span>
              </div>
            </label>
          </div>

          <button type="submit" class="btn btn-primary btn-block" id="coSubmitBtn" style="margin-top:20px">Proceed to Payment · ${inr(totalValue())}</button>
        </form>
        <div class="summary">
          <h3 style="margin-bottom:10px">${cartCount()} item${cartCount() === 1 ? "" : "s"}</h3>
          ${lines.map((l) => {
            const ps = perProductShipping().breakdown.find((x) => x.productId === l.productId);
            return `<div class="sum-row"><span>${l.qty} × ${esc(l.name)}<br><small>${esc(l.label)} · ${ps ? (ps.fee ? `Ship ${inr(ps.fee)}` : "Free ship") : ""}${ps ? ` · ${esc(ps.delivery)}` : ""}</small></span><b>${inr(l.price * l.qty)}</b></div>`;
          }).join("")}
          <div class="sum-row" style="border-top:1px solid var(--line);margin-top:8px;padding-top:10px"><span>Subtotal</span><b>${inr(subtotal())}</b></div>
          ${ui.coupon ? `<div class="sum-row"><span>Discount (${esc(ui.coupon.code)})</span><b>− ${inr(discountValue())}</b></div>` : ""}
          <div class="sum-row"><span>Shipping (per product)</span><b>${shippingValue() ? inr(shippingValue()) : "Free"}</b></div>
          <div class="sum-row"><span>Includes GST (${taxRate()}%)</span><b>${inr(taxValue())}</b></div>
          <div class="sum-total"><span>Total</span><span>${inr(totalValue())}</span></div>
        </div>
      </div>
    </div>`;
  }

  function viewOrder() {
    const o = ui.loadedOrder;
    if (!o) return `<div class="wrap empty"><h1>Order not found</h1><a class="btn btn-primary" href="#/account">View orders</a></div>`;
    const latestPay = (o.payments && o.payments[0]) || null;
    const canRetry = o.payment_method === "online" && o.payment_status !== "paid" && o.payment_status !== "refunded" && o.status !== "cancelled";
    return `<div class="wrap confirm">
      <div class="tick">${o.payment_status === "failed" || o.status === "cancelled" ? "!" : "✓"}</div>
      <div class="eyebrow">${o.payment_status === "paid" ? "Payment Verified & Order Confirmed" : o.payment_method === "cod" ? "COD Order Confirmed" : "Order Awaiting Payment"}</div>
      <h1 style="margin:8px 0">Thank you, ${esc(o.customer_name)}!</h1>
      <p class="muted">Order <strong>${esc(o.order_no)}</strong> is saved securely in the Suras Parampara database.</p>
      <div class="order-box">
        <div class="sum-row"><span>Order Status</span><b><span class="status ${esc(o.status)}">${esc(o.status.replace("_", " "))}</span></b></div>
        <div class="sum-row"><span>Payment Status</span><b><span class="status ${esc(o.payment_status)}">${esc(o.payment_status.replace("_", " "))}</span></b></div>
        ${latestPay && latestPay.gateway_payment_id ? `<div class="sum-row"><span>Payment Ref</span><b>${esc(latestPay.method_detail || latestPay.method)} · ${esc(latestPay.gateway_payment_id)}</b></div>` : ""}
        <div class="sum-row"><span>Estimated arrival</span><b>${esc(o.eta)}</b></div>
        <div class="sum-row"><span>Ship to</span><b>${esc(o.address)}, ${esc(o.city)} ${esc(o.pincode)}</b></div>
        <div style="border-top:1px solid var(--line);margin:10px 0"></div>
        ${o.items.map((i) => `<div class="sum-row"><span>${i.qty} × ${esc(i.name)} (${esc(i.variant_label)})${i.package_email ? `<br><small>✉ ${esc(i.package_email)}</small>` : ""}<br><small>${i.shipping_fee ? `Ship ${inr(i.shipping_fee)}` : "Free shipping"}${i.delivery_estimate ? ` · ${esc(i.delivery_estimate)}` : ""}</small></span><b>${inr(i.price * i.qty)}</b></div>`).join("")}
        <div class="sum-total"><span>Total</span><span>${inr(o.total)}</span></div>
      </div>
      <div style="display:flex;gap:10px;justify-content:center;margin-top:20px;flex-wrap:wrap">
        ${canRetry ? `<button type="button" class="btn btn-primary" id="retryPayBtn" data-order="${esc(o.order_no)}">Complete Payment Now</button>` : ""}
        <a class="btn btn-primary" href="#/invoice/${esc(o.order_no)}">View Printable Invoice</a>
        <a class="btn btn-ghost" href="#/account">My Orders</a>
        <a class="btn btn-ghost" href="#/shop">Continue Shopping</a>
      </div>
    </div>`;
  }

  function viewInvoice() {
    const o = ui.loadedOrder;
    if (!o) return `<div class="wrap empty"><h1>Invoice not found</h1><a class="btn btn-primary" href="#/account">Back</a></div>`;
    const gross = o.subtotal - (o.discount || 0);
    const taxable = Math.round((gross - o.tax) * 100) / 100;
    const half = Math.round((o.tax / 2) * 100) / 100;
    return `<div class="wrap inv-wrap">
      <div class="inv-actions no-print">
        <a class="btn btn-ghost" href="#/order/${esc(o.order_no)}">← Back to order</a>
        <button type="button" class="btn btn-primary" id="printInvBtn">Print / Save PDF</button>
      </div>
      <div class="inv">
        <div class="inv-head">
          <div class="inv-brand-row">
            <img src="/assets/logo.jpg" alt="Suras Parampara" />
            <div>
              <b style="font-family:var(--serif);font-size:21px;color:var(--green)">${esc(state.cfg.brand.name)}</b>
              <div class="muted" style="font-size:12px">TAX INVOICE · ${esc(state.cfg.brand.sub)}</div>
            </div>
          </div>
          <div style="text-align:right">
            <strong style="letter-spacing:0.08em">INV-${esc(o.order_no)}</strong>
            <div class="muted" style="font-size:12px">${new Date(o.created_at).toLocaleDateString("en-IN")}</div>
          </div>
        </div>
        <div class="inv-meta">
          <div><strong>Billed To</strong><br>${esc(o.customer_name)}<br>${esc(o.address)}<br>${esc(o.city)}, ${esc(o.state)} ${esc(o.pincode)}<br>Phone: ${esc(o.phone)}</div>
          <div><strong>Order Details</strong><br>Order No: ${esc(o.order_no)}<br>Order Status: ${esc(o.status)}<br>Payment: ${esc(o.payment_status.toUpperCase())} (${esc(o.payment_method.toUpperCase())})</div>
        </div>
        <table class="inv-table">
          <thead><tr><th>#</th><th>Item</th><th class="r">Qty</th><th class="r">Rate</th><th class="r">Ship</th><th class="r">Amount</th></tr></thead>
          <tbody>
            ${o.items.map((i, idx) => `<tr><td>${idx + 1}</td><td><b>${esc(i.name)}</b><br><span class="muted">${esc(i.variant_label)}${i.package_email ? ` · ✉ ${esc(i.package_email)}` : ""}</span></td><td class="r">${i.qty}</td><td class="r">${inr(i.price)}</td><td class="r">${i.shipping_fee ? inr(i.shipping_fee) : "Free"}</td><td class="r">${inr(i.price * i.qty)}</td></tr>`).join("")}
          </tbody>
        </table>
        <div class="inv-foot">
          <div class="muted"><strong>Thank you for choosing ${esc(state.cfg.brand.name)}.</strong><br>Electronically generated receipt verified by server.</div>
          <div class="inv-total">
            <div class="row"><span>Subtotal</span><b>${inr(o.subtotal)}</b></div>
            ${o.discount ? `<div class="row"><span>Discount (${esc(o.coupon)})</span><b>− ${inr(o.discount)}</b></div>` : ""}
            <div class="row"><span>Taxable Value</span><b>${inr(taxable)}</b></div>
            <div class="row"><span>CGST (${(o.taxRate / 2).toFixed(1)}%)</span><b>${inr(half)}</b></div>
            <div class="row"><span>SGST (${(o.taxRate / 2).toFixed(1)}%)</span><b>${inr(o.tax - half)}</b></div>
            <div class="row"><span>Shipping</span><b>${o.shipping ? inr(o.shipping) : "Free"}</b></div>
            <div class="row grand"><span>Total</span><b>${inr(o.total)}</b></div>
          </div>
        </div>
      </div>
    </div>`;
  }

  function viewWishlist() {
    const items = state.products.filter((p) => state.wishlist.includes(p.id));
    if (!items.length) {
      return `<div class="wrap empty" style="padding:70px 16px"><h1>No saved products yet</h1><p>Tap the heart icon on any product to save it here.</p><a class="btn btn-primary" href="#/shop">Browse products</a></div>`;
    }
    return `<div class="wrap"><div class="shop-head"><div><h1>Saved Wishlist</h1><div class="muted">${items.length} item${items.length === 1 ? "" : "s"}</div></div></div><div class="grid" style="padding-bottom:44px">${items.map(productCard).join("")}</div></div>`;
  }

  function viewAccount() {
    if (!state.user) {
      ui.postLoginHash = "#/account";
      location.hash = "#/login";
      return `<div class="spin"></div>`;
    }
    const isAdmin = state.user.role === "admin";
    const list = ui.myOrders || [];
    return `<div class="wrap" style="padding:20px 18px 48px">
      <div class="shop-head">
        <div>
          <h1>Hello, ${esc(state.user.name)}</h1>
          <div class="muted">${esc(state.user.email)} · <span class="status ${esc(state.user.role)}">${esc(state.user.role)}</span></div>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          ${isAdmin ? `<a class="btn btn-yellow" href="#/admin">Open Admin Console</a>` : ""}
          <button type="button" class="btn btn-ghost" id="logoutBtn">Sign Out</button>
        </div>
      </div>
      <div class="cart-layout">
        <div>
          <h3 style="margin-bottom:12px">Your orders (${list.length})</h3>
          ${list.length
            ? list.map((o) => `<div class="order-card">
                <div class="top">
                  <b>${esc(o.order_no)}</b>
                  <span><span class="status ${esc(o.payment_status)}">${esc(o.payment_status.replace("_", " "))}</span> <span class="status ${esc(o.status)}">${esc(o.status.replace("_", " "))}</span></span>
                  <span>${new Date(o.created_at).toLocaleDateString("en-IN")}</span>
                </div>
                ${o.items.map((i) => `<div class="sum-row"><span>${i.qty} × ${esc(i.name)} (${esc(i.variant_label)})${i.package_email ? `<br><small>✉ ${esc(i.package_email)}</small>` : ""}<br><small>${i.shipping_fee ? `Ship ${inr(i.shipping_fee)}` : "Free shipping"}${i.delivery_estimate ? ` · ${esc(i.delivery_estimate)}` : ""}</small></span><b>${inr(i.price * i.qty)}</b></div>`).join("")}
                <div class="sum-total"><span>Total</span><span>${inr(o.total)}</span></div>
                <div style="margin-top:8px;display:flex;gap:14px">
                  <a class="link" href="#/order/${esc(o.order_no)}">Order details</a>
                  <a class="link" href="#/invoice/${esc(o.order_no)}">Invoice</a>
                </div>
              </div>`).join("")
            : `<p class="muted">No orders placed yet. <a class="link" href="#/shop">Start shopping →</a></p>`}
        </div>
        <div style="display:grid;gap:16px">
          <div class="summary">
            <h3 style="margin-bottom:10px">Profile Details</h3>
            <form id="profForm">
              <div class="field"><label for="profName">Full Name</label><input id="profName" value="${esc(state.user.name || "")}" required /></div>
              <div class="field" style="margin-top:8px"><label for="profCity">City</label><input id="profCity" value="${esc(state.user.city || "")}" /></div>
              <div class="field" style="margin-top:8px"><label for="profPhone">Mobile</label><input id="profPhone" value="${esc(state.user.phone || "")}" /></div>
              <button type="submit" class="btn btn-primary btn-block" style="margin-top:12px">Save Profile</button>
            </form>
          </div>
          <div class="summary">
            <h3 style="margin-bottom:10px">Change Password</h3>
            <form id="pwForm">
              <div class="field"><label for="cp-cur">Current Password</label><input id="cp-cur" type="password" required /></div>
              <div class="field" style="margin-top:8px"><label for="cp-new">New Password</label><input id="cp-new" type="password" required placeholder="Min 8 chars, letter + number" /></div>
              <button type="submit" class="btn btn-ghost btn-block" style="margin-top:12px">Update Password</button>
            </form>
          </div>
        </div>
      </div>
    </div>`;
  }

  const STATIC_PAGES = {
    about: `<h1>About Suras Parampara</h1><p>Suras Parampara brings honest, heritage-crafted farm staples directly from partner farms to your kitchen — slow stone-ground flours, Vedic bilona A2 ghee, wood-pressed oils, and raw forest honey.</p>`,
    faq: `<h1>Frequently Asked Questions</h1>
      <details class="faq" open><summary>How do I log in as an Admin?</summary><p>Use the <strong>normal sign-in page</strong> (<code>#/login</code>). If your account has the server-side <code>admin</code> role, the <strong>Admin Console</strong> button automatically appears in the header, menu, and account page.</p></details>
      <details class="faq"><summary>What coupon codes work?</summary><p>Use <code>KHAPLI12</code> (12% off), <code>FIRST200</code> (₹200 off ₹1,499+), <code>HARVEST10</code> (10% off ₹2,000+), or <code>MEMBER18</code> (18% off ₹3,500+).</p></details>
      <details class="faq"><summary>Is my payment data safe?</summary><p>Yes. Every order price is computed server-side, card numbers are never stored in the database, and payments are confirmed via HMAC-SHA256 signature verification.</p></details>`,
    contact: `<h1>Contact Suras Parampara</h1><p>Email: support@surasparampara.local — Update contact details inside <code>src/seed-data.js</code> or via Admin Console before public launch.</p>`,
    returns: `<h1>Returns &amp; Refunds</h1><p>Orders can be cancelled prior to dispatch with automatic stock restoration, and paid transactions can be refunded directly from the Admin Payments ledger.</p>`,
    privacy: `<h1>Privacy Policy</h1><p>Passwords are stored solely as salted <code>scrypt</code> hashes. Session tokens are stored hashed inside SQLite and delivered via <code>HttpOnly; SameSite=Lax</code> cookies.</p>`,
    terms: `<h1>Terms of Service</h1><p>Replace this template with counsel-reviewed terms before accepting live commercial payments.</p>`
  };

  /* ---------------- Main Render ---------------- */
  async function render() {
    const r = parseRoute();
    closeAll();
    markNav(r.path);

    if (r.path === "/admin") {
      if (!state.user) {
        ui.postLoginHash = "#/admin";
        toast("Please sign in with an admin account to continue.", true);
        location.hash = "#/login";
        return;
      }
      if (state.user.role !== "admin") {
        window.SP_ADMIN.hide();
        $("#app").innerHTML = `<div class="wrap empty" style="padding:72px 18px">
          <div class="tick" style="background:#fde2de;border-color:var(--danger);color:var(--danger)">!</div>
          <h1 style="color:var(--danger)">Access Denied (403)</h1>
          <p>Your account (<b>${esc(state.user.email)}</b>) is a standard customer account. Administrator privileges are required to open this console.</p>
          <a class="btn btn-primary" href="#/account">Go to My Account</a>
        </div>`;
        return;
      }
      $("#app").innerHTML = "";
      await window.SP_ADMIN.draw(state);
      return;
    }

    window.SP_ADMIN.hide();

    if (r.path === "/shop" || r.path.startsWith("/shop/")) {
      const fromPath = r.path.startsWith("/shop/") ? r.path.split("/")[2] : "";
      ui.filters = {
        cat: r.params.get("cat") || fromPath || "",
        concern: r.params.get("concern") || "",
        q: r.params.get("q") || "",
        sort: r.params.get("sort") || "featured"
      };
    }

    if (r.path === "/account" && state.user) {
      try {
        ui.myOrders = (await window.SP_API.get("/api/orders")).orders;
      } catch {
        ui.myOrders = [];
      }
    }

    if ((r.path.startsWith("/order/") || r.path.startsWith("/invoice/")) && state.user) {
      const orderNo = r.path.split("/")[2];
      try {
        ui.loadedOrder = (await window.SP_API.get(`/api/orders/${encodeURIComponent(orderNo)}`)).order;
      } catch {
        ui.loadedOrder = null;
      }
    } else if (r.path.startsWith("/order/") || r.path.startsWith("/invoice/")) {
      ui.postLoginHash = location.hash;
      location.hash = "#/login";
      return;
    }

    let html = "";
    if (r.path === "/") html = viewHome();
    else if (r.path === "/shop" || r.path.startsWith("/shop/")) html = viewShop();
    else if (r.path.startsWith("/p/")) html = viewProduct(r.path.split("/")[2]);
    else if (r.path === "/cart") html = viewCart();
    else if (r.path === "/login") html = viewLogin();
    else if (r.path === "/checkout") html = viewCheckout();
    else if (r.path.startsWith("/order/")) html = viewOrder();
    else if (r.path.startsWith("/invoice/")) html = viewInvoice();
    else if (r.path === "/wishlist") html = viewWishlist();
    else if (r.path === "/account") html = viewAccount();
    else if (STATIC_PAGES[r.path.slice(1)]) html = `<div class="wrap"><div class="prose">${STATIC_PAGES[r.path.slice(1)]}</div></div>`;
    else html = `<div class="wrap empty"><h1>Page not found</h1><a class="btn btn-primary" href="#/">Return home</a></div>`;

    $("#app").innerHTML = html;
    syncBadges();
    renderCartDrawer();
    bindViewEvents();
    window.scrollTo(0, 0);
  }

  function showSlide(i) {
    ui.slide = i;
    const hero = $("#hero");
    if (!hero) return;
    $$(".slide").forEach((s, k) => s.classList.toggle("on", k === i));
    $$("[data-dot]").forEach((d, k) => d.classList.toggle("on", k === i));
    hero.style.background = window.SP_SLIDES[i].bg;
  }

  function openFilterSheet() {
    const f = ui.filters;
    $("#filterBody").innerHTML = `
      <h4>Category</h4>
      <div class="opt"><input type="radio" name="fcat" value="" ${!f.cat ? "checked" : ""} /> <span>All products</span></div>
      ${state.categories.map((c) => `<div class="opt"><input type="radio" name="fcat" value="${esc(c.slug)}" ${f.cat === c.slug ? "checked" : ""} /> <span>${esc(c.name)}</span></div>`).join("")}
      <h4>Concern</h4>
      <div class="opt"><input type="radio" name="fcon" value="" ${!f.concern ? "checked" : ""} /> <span>Any</span></div>
      ${state.concerns.map((c) => `<div class="opt"><input type="radio" name="fcon" value="${esc(c.slug)}" ${f.concern === c.slug ? "checked" : ""} /> <span>${esc(c.name)}</span></div>`).join("")}`;
    openDrawer("filterSheet");
  }

  function openSortSheet() {
    const opts = [["featured", "Featured"], ["price-asc", "Price: low to high"], ["price-desc", "Price: high to low"], ["discount", "Biggest saving"], ["rating", "Top rated"], ["newest", "Newest"]];
    $("#sortBody").innerHTML = opts.map(([v, l]) => `<div class="opt"><input type="radio" name="fsort" value="${v}" ${ui.filters.sort === v ? "checked" : ""} /> <span>${l}</span></div>`).join("");
    openDrawer("sortSheet");
  }

  async function logout() {
    try { await window.SP_API.post("/api/auth/logout", {}); } catch {}
    state.user = null;
    window.SP_API.setCsrf(null);
    syncAuthChrome();
    toast("Signed out securely");
    location.hash = "#/";
  }

  function bindViewEvents() {
    const hero = $("#hero");
    if (hero) {
      clearInterval(ui.slideTimer);
      ui.slideTimer = setInterval(() => {
        if (parseRoute().path !== "/") return;
        showSlide((ui.slide + 1) % window.SP_SLIDES.length);
      }, 6500);
      hero.addEventListener("click", (e) => {
        const dot = e.target.closest("[data-dot]");
        if (dot) showSlide(Number(dot.dataset.dot));
      });
    }

    const picksTabs = $("#picksTabs");
    if (picksTabs) {
      picksTabs.addEventListener("click", (e) => {
        const b = e.target.closest("[data-pick]");
        if (!b) return;
        $$("#picksTabs .tab").forEach((t) => t.classList.remove("on"));
        b.classList.add("on");
        $$("[data-pickset]").forEach((el, i) => { el.style.display = i === Number(b.dataset.pick) ? "grid" : "none"; });
      });
    }

    const concernTabs = $("#concernTabs");
    if (concernTabs) {
      concernTabs.addEventListener("click", (e) => {
        const b = e.target.closest("[data-concern-tab]");
        if (!b) return;
        $$("#concernTabs .tab").forEach((t) => t.classList.remove("on"));
        b.classList.add("on");
        $$("[data-concern-set]").forEach((el, i) => { el.style.display = i === Number(b.dataset.concernTab) ? "grid" : "none"; });
      });
    }

    const newsForm = $("#newsForm");
    if (newsForm) {
      newsForm.addEventListener("submit", (e) => {
        e.preventDefault();
        newsForm.reset();
        toast("Thanks for subscribing to Suras Parampara!");
      });
    }

    const sortSel = $("#shopSortSelect");
    if (sortSel) sortSel.addEventListener("change", () => goShop({ sort: sortSel.value }));
    const fBtn = $("#openFilterSheetBtn");
    if (fBtn) fBtn.addEventListener("click", openFilterSheet);
    const sBtn = $("#openSortSheetBtn");
    if (sBtn) sBtn.addEventListener("click", openSortSheet);

    // PDP
    const pdpQtyDec = $("#pdpQtyDec");
    if (pdpQtyDec) {
      pdpQtyDec.addEventListener("click", () => { const el = $("#pdpQtyVal"); el.textContent = Math.max(1, Number(el.textContent) - 1); });
      $("#pdpQtyInc").addEventListener("click", () => { const el = $("#pdpQtyVal"); el.textContent = Math.min(20, Number(el.textContent) + 1); });
      $("#pdpAddBtn").addEventListener("click", () => {
        const sel = $("#variantPick button.on");
        addToCart(ui.currentProduct, sel ? sel.dataset.pdpVar : null, Number($("#pdpQtyVal").textContent), true);
      });
      $("#pdpBuyBtn").addEventListener("click", () => {
        const sel = $("#variantPick button.on");
        addToCart(ui.currentProduct, sel ? sel.dataset.pdpVar : null, Number($("#pdpQtyVal").textContent), false);
        location.hash = "#/checkout";
      });
    }

    const revForm = $("#reviewForm");
    if (revForm) {
      revForm.addEventListener("click", (e) => {
        const st = e.target.closest("[data-r]");
        if (!st) return;
        const val = Number(st.dataset.r);
        $("#revRating").value = String(val);
        $$("#revStars .rstar").forEach((b) => b.classList.toggle("on", Number(b.dataset.r) <= val));
      });
      revForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        $("#revErr").textContent = "";
        try {
          await window.SP_API.post("/api/reviews", {
            slug: revForm.dataset.slug,
            city: $("#revCity").value,
            rating: Number($("#revRating").value),
            body: $("#revBody").value
          });
          await refreshBootstrap();
          toast("Review posted!");
          render();
        } catch (err) {
          $("#revErr").textContent = err.message;
        }
      });
    }

    // Coupon
    const cpBtn = $("#applyCouponBtn");
    if (cpBtn) {
      cpBtn.addEventListener("click", async () => {
        try {
          const out = await window.SP_API.post("/api/coupons/validate", {
            code: $("#couponIn").value,
            items: cartLines().map((l) => ({ variantId: l.variantId, qty: l.qty }))
          });
          ui.coupon = out.coupon;
          toast(out.coupon ? `${out.coupon.code} applied!` : "Coupon cleared");
          render();
        } catch (err) {
          ui.coupon = null;
          toast(err.message, true);
          render();
        }
      });
    }

    // Login / Register
    const authTabs = $$("[data-authmode]");
    authTabs.forEach((b) => b.addEventListener("click", () => {
      ui.authMode = b.dataset.authmode;
      render();
    }));

    const pwToggle = $("#pwToggleBtn");
    if (pwToggle) {
      pwToggle.addEventListener("click", () => {
        const inp = $("#au-password");
        const isPw = inp.type === "password";
        inp.type = isPw ? "text" : "password";
        pwToggle.textContent = isPw ? "Hide" : "Show";
      });
    }

    const pwInp = $("#au-password");
    const meter = $("#pwMeterBar");
    if (pwInp && meter) {
      pwInp.addEventListener("input", () => {
        const v = pwInp.value;
        let score = 0;
        if (v.length >= 8) score++;
        if (/[A-Z]/.test(v) && /[a-z]/.test(v)) score++;
        if (/\d/.test(v)) score++;
        if (/[^A-Za-z0-9]/.test(v)) score++;
        const colors = ["#e53927", "#f59e0b", "#84cc16", "#1b6f3b"];
        meter.style.width = `${(score / 4) * 100}%`;
        meter.style.background = colors[Math.max(0, score - 1)];
      });
    }

    const authForm = $("#authForm");
    if (authForm) {
      authForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        const errEl = $("#authErr");
        const btn = $("#authSubmitBtn");
        errEl.textContent = "";
        btn.disabled = true;
        try {
          const isReg = ui.authMode === "register";
          const res = isReg
            ? await window.SP_API.post("/api/auth/register", {
                name: $("#au-name").value,
                email: $("#au-email").value,
                password: $("#au-password").value,
                city: $("#au-city").value,
                phone: $("#au-phone").value
              })
            : await window.SP_API.post("/api/auth/login", {
                email: $("#au-email").value,
                password: $("#au-password").value
              });
          state.user = res.user;
          syncAuthChrome();
          if (state.user.role === "admin") {
            toast(`Welcome back, Admin ${state.user.name}!`);
            const next = ui.postLoginHash || "#/admin";
            ui.postLoginHash = null;
            location.hash = next;
          } else {
            toast(`Welcome, ${state.user.name}!`);
            const next = ui.postLoginHash || "#/account";
            ui.postLoginHash = null;
            location.hash = next;
          }
        } catch (err) {
          errEl.textContent = err.message;
          btn.disabled = false;
        }
      });
    }

    // Checkout Payment Method selection
    $$(".pay-opt").forEach((lbl) => {
      lbl.addEventListener("click", () => {
        $$(".pay-opt").forEach((x) => x.classList.remove("on"));
        lbl.classList.add("on");
        const radio = lbl.querySelector("input");
        if (radio) radio.checked = true;
        const btn = $("#coSubmitBtn");
        if (btn) {
          btn.textContent = lbl.dataset.pm === "cod"
            ? `Place COD Order · ${inr(totalValue())}`
            : `Proceed to Payment · ${inr(totalValue())}`;
        }
      });
    });

    const coForm = $("#checkoutForm");
    if (coForm) {
      coForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        ["name", "phone", "address", "city", "pincode"].forEach((k) => {
          const err = $("#e-" + k); if (err) err.textContent = "";
          const inp = $("#co-" + k); if (inp) inp.classList.remove("bad");
        });
        const btn = $("#coSubmitBtn");
        btn.disabled = true;
        const paymentMethod = (coForm.querySelector('input[name="payMethod"]:checked') || {}).value || "online";
        try {
          const idempotencyKey = "idem-" + Date.now() + "-" + Math.random().toString(36).slice(2, 8);
          const created = await window.SP_API.post("/api/orders", {
            customer: {
              name: $("#co-name").value,
              phone: $("#co-phone").value,
              address: $("#co-address").value,
              city: $("#co-city").value,
              pincode: $("#co-pincode").value,
              state: $("#co-state").value
            },
            items: cartLines().map((l) => ({ variantId: l.variantId, qty: l.qty })),
            couponCode: ui.coupon ? ui.coupon.code : "",
            paymentMethod,
            idempotencyKey
          });

          // Clear cart once order is safely created on server
          state.cart = {};
          ui.coupon = null;
          saveCart();
          syncBadges();

          if (paymentMethod === "cod") {
            await refreshBootstrap();
            toast("COD order placed!");
            location.hash = "#/order/" + created.order.order_no;
            return;
          }

          // Launch Payment Gateway Modal
          const payResult = await window.SP_PAYMENT_UI.open(created.order, created.payment);
          await refreshBootstrap();
          if (payResult.ok) {
            toast("Payment verified & order confirmed!");
          } else {
            toast("Payment pending — you can complete it anytime from your order page.", true);
          }
          location.hash = "#/order/" + created.order.order_no;
        } catch (err) {
          btn.disabled = false;
          if (err.fields) {
            Object.entries(err.fields).forEach(([k, msg]) => {
              const eEl = $("#e-" + k); if (eEl) eEl.textContent = msg;
              const iEl = $("#co-" + k); if (iEl) iEl.classList.add("bad");
            });
          }
          toast(err.message, true);
        }
      });
    }

    const retryBtn = $("#retryPayBtn");
    if (retryBtn) {
      retryBtn.addEventListener("click", async () => {
        try {
          const orderNo = retryBtn.dataset.order;
          const res = await window.SP_API.post(`/api/orders/${encodeURIComponent(orderNo)}/retry-payment`, {});
          const payRes = await window.SP_PAYMENT_UI.open(res.order, res.payment);
          if (payRes.ok) toast("Payment verified!");
          render();
        } catch (err) {
          toast(err.message, true);
        }
      });
    }

    const printBtn = $("#printInvBtn");
    if (printBtn) printBtn.addEventListener("click", () => window.print());

    const logoutBtn = $("#logoutBtn");
    if (logoutBtn) logoutBtn.addEventListener("click", logout);

    const profForm = $("#profForm");
    if (profForm) {
      profForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        try {
          const res = await window.SP_API.patch("/api/auth/profile", {
            name: $("#profName").value,
            city: $("#profCity").value,
            phone: $("#profPhone").value
          });
          state.user = res.user;
          syncAuthChrome();
          toast("Profile updated!");
        } catch (err) {
          toast(err.message, true);
        }
      });
    }

    const pwForm = $("#pwForm");
    if (pwForm) {
      pwForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        try {
          await window.SP_API.post("/api/auth/change-password", {
            currentPassword: $("#cp-cur").value,
            newPassword: $("#cp-new").value
          });
          pwForm.reset();
          toast("Password updated securely!");
        } catch (err) {
          toast(err.message, true);
        }
      });
    }
  }

  /* ---------------- Global Delegated Events ---------------- */
  document.addEventListener("click", (e) => {
    const wish = e.target.closest("[data-wish]");
    if (wish) { toggleWish(wish.dataset.wish); return; }

    const add = e.target.closest("[data-add]");
    if (add) {
      const card = add.closest(".card");
      const sel = card ? card.querySelector("[data-var-select]") : null;
      const p = state.products.find((x) => x.id === Number(add.dataset.add));
      if (p) addToCart(p, sel ? sel.value : null, 1, true);
      return;
    }

    const cstep = e.target.closest("[data-cstep]");
    if (cstep) {
      const [key, delta] = cstep.dataset.cstep.split(":");
      setCartQty(key, (state.cart[key] ? state.cart[key].qty : 0) + Number(delta));
      return;
    }

    const crem = e.target.closest("[data-cremove]");
    if (crem) { setCartQty(crem.dataset.cremove, 0); return; }

    const cf = e.target.closest("[data-clear-filter]");
    if (cf) { goShop({ [cf.dataset.clearFilter]: "" }); return; }

    const pv = e.target.closest("[data-pdp-var]");
    if (pv) {
      $$("#variantPick button").forEach((b) => b.classList.remove("on"));
      pv.classList.add("on");
      const price = Number(pv.dataset.price);
      const mrp = Number(pv.dataset.mrp);
      $("#pdpPrice").textContent = inr(price);
      $("#pdpMrp").textContent = mrp > price ? inr(mrp) : "";
      $("#pdpSave").textContent = mrp > price ? `Save ${inr(mrp - price)}` : "";
      if (ui.currentProduct) $("#pdpMainArt").innerHTML = packArt(ui.currentProduct, pv.dataset.label);
      return;
    }

    const th = e.target.closest("[data-thumb-label]");
    if (th && ui.currentProduct) {
      $$(".thumbs .thumb-item").forEach((x) => x.classList.remove("on"));
      th.classList.add("on");
      $("#pdpMainArt").innerHTML = packArt(ui.currentProduct, th.dataset.thumbLabel);
      return;
    }

    const pt = e.target.closest("[data-ptab]");
    if (pt) {
      const key = pt.dataset.ptab;
      $$(".ptab-btns button").forEach((b) => b.classList.toggle("on", b === pt));
      ["why", "use", "keep", "rev"].forEach((k) => {
        const panel = $("#ptab-" + k);
        if (panel) panel.style.display = k === key ? "block" : "none";
      });
    }
  });

  document.addEventListener("change", (e) => {
    if (e.target.matches("[data-var-select]")) {
      const opt = e.target.selectedOptions[0];
      const card = e.target.closest(".card");
      const price = Number(opt.dataset.price);
      const mrp = Number(opt.dataset.mrp);
      card.querySelector(".p-price").textContent = inr(price);
      card.querySelector(".p-mrp").textContent = mrp > price ? inr(mrp) : "";
      card.querySelector(".off").textContent = mrp > price ? `${Math.round((1 - price / mrp) * 100)}% off` : "";
      return;
    }
    if (e.target.name === "fsort") {
      closeAll();
      goShop({ sort: e.target.value });
    }
  });

  $("#menuBtn").addEventListener("click", () => openDrawer("menuDrawer"));
  $("#cartBtn").addEventListener("click", () => { renderCartDrawer(); openDrawer("cartDrawer"); });
  $$("[data-close]").forEach((b) => b.addEventListener("click", closeAll));
  $("#overlay").addEventListener("click", closeAll);
  $("#applyFiltersBtn").addEventListener("click", () => {
    const cat = (document.querySelector("input[name=fcat]:checked") || {}).value || "";
    const concern = (document.querySelector("input[name=fcon]:checked") || {}).value || "";
    closeAll();
    goShop({ cat, concern });
  });
  $("#clearFiltersBtn").addEventListener("click", () => {
    closeAll();
    ui.filters = { cat: "", concern: "", q: "", sort: "featured" };
    goShop(ui.filters);
  });
  $("#searchForm").addEventListener("submit", (e) => {
    e.preventDefault();
    goShop({ q: $("#searchInput").value.trim() });
  });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeAll(); });
  window.addEventListener("hashchange", render);

  window.SP_APP = {
    getState: () => state,
    refreshBootstrap,
    logout,
    render,
    toast,
    onUnauthorizedAdmin: () => {
      state.user = null;
      syncAuthChrome();
      toast("Admin authentication required.", true);
      location.hash = "#/login";
    }
  };

  (async function boot() {
    try {
      await refreshBootstrap();
      render();
    } catch (err) {
      $("#app").innerHTML = `<div class="wrap empty"><h1>Unable to load store</h1><p>${esc(err.message)}</p></div>`;
    }
  })();
})();
