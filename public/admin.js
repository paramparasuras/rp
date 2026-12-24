(() => {
  "use strict";

  const box = document.getElementById("adm");
  const toastEl = document.getElementById("admToast");

  let activeTab = "overview";
  let cache = {};
  let tTimer = null;

  const esc = (s) =>
    String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const inr = (n) => "₹" + Number(n || 0).toLocaleString("en-IN");

  function note(msg, bad = false) {
    toastEl.textContent = msg;
    toastEl.className = "on" + (bad ? " bad" : "");
    clearTimeout(tTimer);
    tTimer = setTimeout(() => { toastEl.className = ""; }, 2600);
  }

  function hide() {
    box.hidden = true;
    document.body.style.overflow = "";
  }

  async function loadTabData() {
    const api = window.SP_API;
    if (activeTab === "overview") cache.overview = await api.get("/api/admin/overview");
    else if (activeTab === "orders") cache.orders = (await api.get("/api/admin/orders")).orders;
    else if (activeTab === "payments") cache.payments = (await api.get("/api/admin/payments")).payments;
    else if (activeTab === "products") cache.products = (await api.get("/api/admin/products")).products;
    else if (activeTab === "reviews") cache.reviews = (await api.get("/api/admin/reviews")).reviews;
    else if (activeTab === "customers") cache.users = (await api.get("/api/admin/users")).users;
    else if (activeTab === "audit") cache.logs = (await api.get("/api/admin/audit")).logs;
  }

  function renderBody(state) {
    if (activeTab === "overview") {
      const ov = cache.overview || { stats: {}, latestOrders: [] };
      const st = ov.stats || {};
      return `
        <div class="stats">
          <div class="stat"><span>Verified Paid Sales</span><b>${inr(st.paidSales)}</b></div>
          <div class="stat"><span>Gross Orders Value</span><b>${inr(st.grossSales)}</b></div>
          <div class="stat"><span>Total Orders</span><b>${st.ordersCount || 0}</b></div>
          <div class="stat"><span>Products (${st.lowStock || 0} low)</span><b>${st.productsCount || 0}</b></div>
          <div class="stat"><span>Registered Users</span><b>${st.usersCount || 0}</b></div>
          <div class="stat"><span>Reviews</span><b>${st.reviewsCount || 0}</b></div>
        </div>
        <div class="adm-card">
          <strong>Latest Orders</strong>
          <table style="margin-top:10px">
            <thead><tr><th>Order</th><th>Customer</th><th>Payment</th><th>Status</th><th>Total</th></tr></thead>
            <tbody>
              ${(ov.latestOrders || []).map((o) => `<tr>
                <td><b>${esc(o.order_no)}</b></td>
                <td>${esc(o.customer_name)}<br><small class="muted">${esc(o.city)}</small></td>
                <td><span class="status ${esc(o.payment_status)}">${esc(o.payment_status.replace("_", " "))}</span></td>
                <td><span class="status ${esc(o.status)}">${esc(o.status.replace("_", " "))}</span></td>
                <td><b>${inr(o.total)}</b></td>
              </tr>`).join("") || '<tr><td colspan="5" class="muted">No orders yet.</td></tr>'}
            </tbody>
          </table>
        </div>`;
    }

    if (activeTab === "orders") {
      const orders = cache.orders || [];
      return `<div class="adm-card">
        <table>
          <thead><tr><th>Order</th><th>Customer</th><th>Items</th><th>Payment</th><th>Status</th><th>Action</th></tr></thead>
          <tbody>
            ${orders.map((o) => `<tr>
              <td><b>${esc(o.order_no)}</b><br><small class="muted">${new Date(o.created_at).toLocaleDateString("en-IN")}</small></td>
              <td>${esc(o.customer_name)}<br><small class="muted">${esc(o.city)} · ${esc(o.phone)}</small></td>
              <td>${o.items.map((i) => `${i.qty} × ${esc(i.name)}`).join("<br>")}</td>
              <td><b>${inr(o.total)}</b><br><span class="status ${esc(o.payment_status)}">${esc(o.payment_status.replace("_", " "))}</span></td>
              <td><span class="status ${esc(o.status)}">${esc(o.status.replace("_", " "))}</span></td>
              <td style="white-space:nowrap">
                ${o.status === "pending" ? `<button type="button" class="adm-btn primary" data-ord="${esc(o.order_no)}:packed">Pack</button> ` : ""}
                ${o.status === "packed" ? `<button type="button" class="adm-btn" data-ord="${esc(o.order_no)}:shipped">Ship</button> ` : ""}
                ${o.status === "shipped" ? `<button type="button" class="adm-btn" data-ord="${esc(o.order_no)}:delivered">Deliver</button> ` : ""}
                ${o.payment_status === "cod_pending" && o.status !== "cancelled" ? `<button type="button" class="adm-btn" data-ordpay="${esc(o.order_no)}:paid">Mark Paid</button> ` : ""}
                ${o.status !== "cancelled" && o.status !== "delivered" ? `<button type="button" class="adm-btn danger" data-ord="${esc(o.order_no)}:cancelled">Cancel</button>` : ""}
              </td>
            </tr>`).join("") || '<tr><td colspan="6" class="muted">No orders yet.</td></tr>'}
          </tbody>
        </table>
      </div>`;
    }

    if (activeTab === "payments") {
      const payments = cache.payments || [];
      return `<div class="adm-card">
        <strong>Payment Gateway Ledger</strong>
        <table style="margin-top:10px">
          <thead><tr><th>Order</th><th>Customer</th><th>Method</th><th>Gateway Ref</th><th>Amount</th><th>Status</th><th>Action</th></tr></thead>
          <tbody>
            ${payments.map((p) => `<tr>
              <td><b>${esc(p.order_no)}</b></td>
              <td>${esc(p.customer_name || "")}<br><small class="muted">${esc(p.customer_email || "")}</small></td>
              <td>${esc(p.method || "—")}<br><small class="muted">${esc(p.method_detail || "")}</small></td>
              <td><small>${esc(p.gateway_payment_id || p.gateway_order_id)}</small>${p.signature_verified ? '<br><span class="status paid">HMAC OK</span>' : ""}</td>
              <td><b>${inr(p.amount)}</b></td>
              <td><span class="status ${esc(p.status)}">${esc(p.status)}</span></td>
              <td>${p.status === "paid" ? `<button type="button" class="adm-btn danger" data-refund="${p.id}">Refund</button>` : "—"}</td>
            </tr>`).join("") || '<tr><td colspan="7" class="muted">No online payment transactions yet.</td></tr>'}
          </tbody>
        </table>
      </div>`;
    }

    if (activeTab === "products") {
      const products = cache.products || [];
      return `
        <div class="adm-card">
          <strong>Add New Product</strong>
          <form id="admAddProd" class="adm-grid2" style="margin-top:10px">
            <div class="adm-section-title">Basic Info &amp; Pricing</div>
            <label>Product Name<input class="adm-input" id="np-name" required placeholder="e.g. Organic Honey Ginger" /></label>
            <label>Category
              <select class="adm-input" id="np-cat">
                ${(state.categories || []).map((c) => `<option value="${esc(c.slug)}">${esc(c.name)}</option>`).join("")}
              </select>
            </label>
            <label>Default Pack Size<input class="adm-input" id="np-label" value="500 g" required /></label>
            <label>Tagline<input class="adm-input" id="np-tag" placeholder="Small batch | Pure heritage" /></label>
            <label>Price (₹)<input class="adm-input" id="np-price" type="number" min="1" required /></label>
            <label>MRP (₹)<input class="adm-input" id="np-mrp" type="number" min="1" required /></label>
            <label>Initial Stock<input class="adm-input" id="np-stock" type="number" min="0" value="50" required /></label>
            <label>Product Image (PNG / JPG / WebP, max 5 MB)
              <input class="adm-input" id="np-image" type="file" accept="image/png,image/jpeg,image/webp,image/gif" />
              <div class="adm-upload-preview" id="np-preview"></div>
            </label>
            <label style="grid-column:1 / -1">Description<textarea class="adm-input" id="np-desc" placeholder="Describe this product..."></textarea></label>

            <div class="adm-section-title">Product Details (Tabs)</div>
            <label>Why It Stands Out (one bullet per line)<textarea class="adm-input" id="np-notes" placeholder="Small batch crafted&#10;Zero preservatives&#10;Direct from partner farms"></textarea></label>
            <label>Ingredients<textarea class="adm-input" id="np-ing" placeholder="e.g. 100% pure A2 cow milk fat."></textarea></label>
            <label>How To Use<textarea class="adm-input" id="np-usage" placeholder="e.g. Ideal for tadka, rotis, or warm milk."></textarea></label>
            <label>Storage Instructions<textarea class="adm-input" id="np-storage" placeholder="e.g. Store in a cool, dry place."></textarea></label>

            <div class="adm-section-title">Individual Package Email, Shipping &amp; Delivery</div>
            <label>Package / Label Email (optional)<input class="adm-input" id="np-email" type="email" placeholder="batch-care@surasparampara.local" /></label>
            <label>Delivery Estimate<input class="adm-input" id="np-delivery" value="2–5 days" placeholder="e.g. 2–4 business days" /></label>
            <label>Shipping Cost for This Product (₹)<input class="adm-input" id="np-ship" type="number" min="0" value="79" required /></label>
            <label>Free Shipping Above (₹, 0 = always charge above)<input class="adm-input" id="np-freeabove" type="number" min="0" value="999" /></label>

            <div style="grid-column:1 / -1;display:flex;justify-content:flex-end;margin-top:6px"><button type="submit" class="adm-btn primary">Add Product</button></div>
          </form>
        </div>
        <div class="adm-card">
          <table>
            <thead><tr><th>Image</th><th>Product</th><th>Shipping / Delivery</th><th>Price</th><th>MRP</th><th>Stock</th><th>Actions</th></tr></thead>
            <tbody>
              ${products.map((p) => {
                const v = p.variants[0] || { price: 0, mrp: 0, stock: 0 };
                const thumb = p.image && /^(\/|https?:\/\/)/.test(p.image)
                  ? `<img src="${esc(p.image)}" alt="${esc(p.name)}" />`
                  : window.SP_PACK_SVG(p);
                const shipTxt = Number(p.shippingFee) === 0
                  ? "Free shipping"
                  : `${inr(p.shippingFee)}${Number(p.freeShippingAbove) > 0 ? ` (free ≥ ${inr(p.freeShippingAbove)})` : ""}`;
                return `<tr>
                  <td>
                    <div class="adm-img-cell">
                      <div class="adm-thumb">${thumb}</div>
                      <div class="adm-img-actions">
                        <label class="adm-btn sm" style="cursor:pointer">
                          ${p.image ? "Change" : "Upload"}
                          <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" data-pimg="${p.id}" hidden />
                        </label>
                        ${p.image ? `<button type="button" class="adm-btn sm danger" data-pimgdel="${p.id}">Remove</button>` : ""}
                      </div>
                    </div>
                  </td>
                  <td><b>${esc(p.name)}</b><br><small class="muted">${esc(p.categoryName)} · ${esc(v.label)}</small>${p.packageEmail ? `<br><small class="muted">✉ ${esc(p.packageEmail)}</small>` : ""}</td>
                  <td><small><b>${shipTxt}</b><br><span class="muted">${esc(p.deliveryEstimate || "2–5 days")}</span></small></td>
                  <td><input class="adm-input" style="width:78px;margin:0" type="number" min="1" value="${v.price}" data-pprice="${p.id}" /></td>
                  <td><input class="adm-input" style="width:78px;margin:0" type="number" min="1" value="${v.mrp}" data-pmrp="${p.id}" /></td>
                  <td><input class="adm-input" style="width:66px;margin:0" type="number" min="0" value="${v.stock}" data-pstock="${p.id}" /></td>
                  <td style="white-space:nowrap">
                    <button type="button" class="adm-btn primary sm" data-psave="${p.id}">Save</button>
                    <button type="button" class="adm-btn sm" data-pedit="${p.id}">Edit Details</button>
                    <button type="button" class="adm-btn danger sm" data-pdel="${p.id}" data-pname="${esc(p.name)}">Delete</button>
                  </td>
                </tr>`;
              }).join("") || '<tr><td colspan="7" class="muted">No products found.</td></tr>'}
            </tbody>
          </table>
        </div>`;
    }

    if (activeTab === "reviews") {
      const reviews = cache.reviews || [];
      return `<div class="adm-card">
        <table>
          <thead><tr><th>Product</th><th>Author</th><th>Rating</th><th>Review</th><th></th></tr></thead>
          <tbody>
            ${reviews.map((r) => `<tr>
              <td><b>${esc(r.product)}</b></td>
              <td>${esc(r.name)}${r.verified_purchase ? '<br><span class="status paid">Verified</span>' : ""}</td>
              <td>${r.rating} ★</td>
              <td>${esc(r.body)}</td>
              <td><button type="button" class="adm-btn danger" data-rdel="${r.id}">Delete</button></td>
            </tr>`).join("") || '<tr><td colspan="5" class="muted">No reviews posted yet.</td></tr>'}
          </tbody>
        </table>
      </div>`;
    }

    if (activeTab === "customers") {
      const users = cache.users || [];
      return `<div class="adm-card">
        <strong>Registered Users</strong>
        <table style="margin-top:10px">
          <thead><tr><th>Name</th><th>Email</th><th>Role</th><th>City</th><th>Orders</th><th>Last Login</th></tr></thead>
          <tbody>
            ${users.map((u) => `<tr>
              <td><b>${esc(u.name)}</b></td>
              <td>${esc(u.email)}</td>
              <td><span class="status ${esc(u.role)}">${esc(u.role)}</span></td>
              <td>${esc(u.city || "—")}</td>
              <td>${u.orders_count}</td>
              <td>${u.last_login_at ? new Date(u.last_login_at).toLocaleString("en-IN") : "—"}</td>
            </tr>`).join("")}
          </tbody>
        </table>
      </div>`;
    }

    if (activeTab === "audit") {
      const logs = cache.logs || [];
      return `<div class="adm-card">
        <strong>Security &amp; Admin Audit Log</strong>
        <table style="margin-top:10px">
          <thead><tr><th>Time</th><th>Actor</th><th>Action</th><th>Target</th><th>Details</th></tr></thead>
          <tbody>
            ${logs.map((l) => `<tr>
              <td><small>${new Date(l.created_at).toLocaleString("en-IN")}</small></td>
              <td>${esc(l.actor_email || "system")}</td>
              <td><b>${esc(l.action)}</b></td>
              <td>${esc(l.target)}</td>
              <td><small class="muted">${esc(l.details)}</small></td>
            </tr>`).join("") || '<tr><td colspan="5" class="muted">No audit events recorded.</td></tr>'}
          </tbody>
        </table>
      </div>`;
    }

    if (activeTab === "branding") {
      const cfg = state.cfg;
      return `<div class="adm-card">
        <div class="adm-grid2">
          <label>Brand Name<input class="adm-input" id="ab-name" value="${esc(cfg.brand.name)}" /></label>
          <label>Tagline<input class="adm-input" id="ab-sub" value="${esc(cfg.brand.sub)}" /></label>
          <label>Announcement Bar<input class="adm-input" id="ab-ann" value="${esc(cfg.brand.announcement)}" /></label>
          <label>Hero Headline<input class="adm-input" id="ab-hero" value="${esc(cfg.hero.title)}" /></label>
          <label>Primary Brand Red<input class="adm-input" id="ab-primary" type="color" value="${esc(cfg.theme.primary)}" style="height:42px" /></label>
          <label>Deep Accent Red<input class="adm-input" id="ab-terra" type="color" value="${esc(cfg.theme.terra)}" style="height:42px" /></label>
          <label>Brand Yellow<input class="adm-input" id="ab-gold" type="color" value="${esc(cfg.theme.accent)}" style="height:42px" /></label>
          <label>Page Surface<input class="adm-input" id="ab-cream" type="color" value="${esc(cfg.theme.cream)}" style="height:42px" /></label>
        </div>
        <button type="button" class="adm-btn primary" id="ab-save" style="margin-top:14px">Save Branding</button>
      </div>`;
    }

    const cfg = state.cfg;
    return `<div class="adm-card">
      <div class="notice" style="margin-bottom:14px">
        <strong>Per-Product Shipping &amp; Package Email:</strong> Shipping cost, free-shipping threshold, delivery estimate, and package email are now set individually for each product inside <strong>Products → Edit Details</strong>.
      </div>
      <div class="adm-grid2">
        <label>GST Rate (%)<input class="adm-input" id="as-tax" type="number" min="0" max="28" value="${cfg.shop.taxRate}" /></label>
      </div>
      <div style="display:flex;gap:10px;margin-top:16px;flex-wrap:wrap">
        <button type="button" class="adm-btn primary" id="as-save">Save Settings</button>
        <a href="/api/admin/export" class="adm-btn">Export JSON Backup</a>
      </div>
    </div>`;
  }

  async function draw(state) {
    box.hidden = false;
    document.body.style.overflow = "hidden";

    const tabs = [
      ["overview", "Overview"],
      ["orders", "Orders"],
      ["payments", "Payments"],
      ["products", "Products"],
      ["reviews", "Reviews"],
      ["customers", "Customers"],
      ["audit", "Audit Log"],
      ["branding", "Branding"],
      ["settings", "Settings"]
    ];

    box.innerHTML = `<div class="adm-shell">
      <aside class="adm-side">
        <div class="adm-side-brand">
          <img src="/assets/logo.jpg" alt="Suras Parampara" />
          <div>
            <strong>${esc(state.cfg.brand.name)}</strong>
            <small>Signed in as ${esc(state.user.email)}</small>
          </div>
        </div>
        <nav class="adm-nav">
          ${tabs.map(([k, l]) => `<button type="button" class="${activeTab === k ? "on" : ""}" data-atab="${k}">${l}</button>`).join("")}
        </nav>
        <div style="margin-top:auto;display:grid;gap:8px">
          <a href="#/" class="adm-btn" style="justify-content:center">← Back to Store</a>
          <button type="button" class="adm-btn danger" id="admLogoutBtn" style="justify-content:center">Sign Out</button>
        </div>
      </aside>
      <div>
        <div class="adm-top">
          <h2 style="margin:0;color:var(--green)">${esc(tabs.find((t) => t[0] === activeTab)[1])}</h2>
          <div style="display:flex;gap:8px;align-items:center">
            <span class="status admin">RBAC Verified · Admin</span>
            <a href="#/" class="adm-btn">View Store</a>
          </div>
        </div>
        <div class="adm-body" id="admBody"><div class="spin"></div></div>
      </div>
    </div>`;

    try {
      await loadTabData();
      const target = document.getElementById("admBody");
      if (target) target.innerHTML = renderBody(state);
    } catch (err) {
      if (err.status === 401 || err.status === 403) {
        hide();
        window.SP_APP.onUnauthorizedAdmin();
        return;
      }
      const target = document.getElementById("admBody");
      if (target) target.innerHTML = `<div class="notice">${esc(err.message)}</div>`;
    }
  }

  function readFileAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      if (!file) return resolve(null);
      if (file.size > 5 * 1024 * 1024) {
        return reject(new Error("Image must be smaller than 5 MB."));
      }
      const allowed = ["image/png", "image/jpeg", "image/webp", "image/gif"];
      if (!allowed.includes(file.type)) {
        return reject(new Error("Choose a PNG, JPEG, WebP, or GIF image."));
      }
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(new Error("Could not read image file."));
      reader.readAsDataURL(file);
    });
  }

  let newProdImageData = null;

  box.addEventListener("change", async (e) => {
    const state = window.SP_APP.getState();

    // Preview image when adding a new product
    if (e.target.id === "np-image") {
      const file = e.target.files && e.target.files[0];
      const prev = document.getElementById("np-preview");
      if (!file) {
        newProdImageData = null;
        if (prev) prev.innerHTML = "";
        return;
      }
      try {
        newProdImageData = await readFileAsDataUrl(file);
        if (prev) {
          prev.innerHTML = `<img src="${newProdImageData}" alt="Preview" /><small class="muted">${esc(file.name)} (${Math.round(file.size / 1024)} KB)</small>`;
        }
      } catch (err) {
        newProdImageData = null;
        e.target.value = "";
        if (prev) prev.innerHTML = "";
        note(err.message, true);
      }
      return;
    }

    // Upload or replace image on an existing product
    if (e.target.matches("[data-pimg]")) {
      const pid = e.target.dataset.pimg;
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      try {
        const imageData = await readFileAsDataUrl(file);
        await window.SP_API.post(`/api/admin/products/${pid}/image`, { imageData });
        await window.SP_APP.refreshBootstrap();
        note("Product image uploaded!");
        await draw(window.SP_APP.getState());
      } catch (err) {
        e.target.value = "";
        note(err.message || "Image upload failed", true);
      }
    }
  });

  function openEditModal(product, state) {
    closeEditModal();
    const v = product.variants[0] || { label: "500 g", price: 0, mrp: 0, stock: 0 };
    const notesText = Array.isArray(product.notes) ? product.notes.join("\n") : "";
    const modal = document.createElement("div");
    modal.className = "adm-modal";
    modal.id = "admEditModal";
    modal.innerHTML = `<div class="adm-modal-card">
      <div class="adm-modal-head">
        <h3>Edit Product: ${esc(product.name)}</h3>
        <button type="button" class="pg-close" id="admEditClose" aria-label="Close">&times;</button>
      </div>
      <div class="adm-modal-body">
        <form id="admEditProdForm" data-pid="${product.id}" class="adm-grid2">
          <div class="adm-section-title" style="margin-top:0">Basic Info &amp; Pricing</div>
          <label>Product Name<input class="adm-input" id="ep-name" required value="${esc(product.name)}" /></label>
          <label>Category
            <select class="adm-input" id="ep-cat">
              ${(state.categories || []).map((c) => `<option value="${esc(c.slug)}" ${c.slug === product.category ? "selected" : ""}>${esc(c.name)}</option>`).join("")}
            </select>
          </label>
          <label>Tagline<input class="adm-input" id="ep-tag" value="${esc(product.tagline || "")}" /></label>
          <label>Badge (e.g. Trending, Sale, New Launch)<input class="adm-input" id="ep-badge" value="${esc(product.badge || "")}" /></label>
          <label>Default Pack Size<input class="adm-input" id="ep-label" value="${esc(v.label)}" required /></label>
          <label>Stock<input class="adm-input" id="ep-stock" type="number" min="0" value="${v.stock}" required /></label>
          <label>Price (₹)<input class="adm-input" id="ep-price" type="number" min="1" value="${v.price}" required /></label>
          <label>MRP (₹)<input class="adm-input" id="ep-mrp" type="number" min="1" value="${v.mrp}" required /></label>
          <label style="grid-column:1 / -1">Description<textarea class="adm-input" id="ep-desc">${esc(product.description || "")}</textarea></label>

          <div class="adm-section-title">Product Details (Shown on Product Page Tabs)</div>
          <label>Why It Stands Out (one bullet per line)<textarea class="adm-input" id="ep-notes">${esc(notesText)}</textarea></label>
          <label>Ingredients<textarea class="adm-input" id="ep-ing">${esc(product.ingredients || "")}</textarea></label>
          <label>How To Use<textarea class="adm-input" id="ep-usage">${esc(product.usage || "")}</textarea></label>
          <label>Storage Instructions<textarea class="adm-input" id="ep-storage">${esc(product.storage || "")}</textarea></label>

          <div class="adm-section-title">Individual Package Email, Shipping &amp; Delivery</div>
          <label>Package / Label Email (optional)<input class="adm-input" id="ep-email" type="email" value="${esc(product.packageEmail || "")}" placeholder="care@surasparampara.local" /></label>
          <label>Delivery Estimate<input class="adm-input" id="ep-delivery" value="${esc(product.deliveryEstimate || "2–5 days")}" placeholder="e.g. 2–4 business days" /></label>
          <label>Shipping Cost for This Product (₹)<input class="adm-input" id="ep-ship" type="number" min="0" value="${Number(product.shippingFee ?? 79)}" required /></label>
          <label>Free Shipping Above (₹, 0 = always charge shipping)<input class="adm-input" id="ep-freeabove" type="number" min="0" value="${Number(product.freeShippingAbove ?? 0)}" /></label>

          <div style="grid-column:1 / -1;display:flex;gap:10px;justify-content:flex-end;margin-top:10px">
            <button type="button" class="adm-btn" id="admEditCancel">Cancel</button>
            <button type="submit" class="adm-btn primary">Save All Changes</button>
          </div>
        </form>
      </div>
    </div>`;
    box.appendChild(modal);
  }

  function closeEditModal() {
    const m = document.getElementById("admEditModal");
    if (m) m.remove();
  }

  box.addEventListener("click", async (e) => {
    const t = e.target.closest("[data-atab],[data-ord],[data-ordpay],[data-refund],[data-psave],[data-pedit],[data-pdel],[data-pimgdel],[data-rdel],#ab-save,#as-save,#admLogoutBtn,#admEditClose,#admEditCancel");
    if (!t) return;
    const state = window.SP_APP.getState();

    if (t.id === "admEditClose" || t.id === "admEditCancel") {
      closeEditModal();
      return;
    }

    if (t.dataset.pedit) {
      const prod = (cache.products || []).find((x) => x.id === Number(t.dataset.pedit));
      if (prod) openEditModal(prod, state);
      return;
    }

    if (t.dataset.atab) {
      activeTab = t.dataset.atab;
      await draw(state);
      return;
    }

    if (t.id === "admLogoutBtn") {
      await window.SP_APP.logout();
      hide();
      return;
    }

    try {
      if (t.dataset.ord) {
        const [no, st] = t.dataset.ord.split(":");
        await window.SP_API.patch(`/api/admin/orders/${encodeURIComponent(no)}`, { status: st });
        note(`${no} marked ${st}`);
        await draw(state);
        return;
      }

      if (t.dataset.ordpay) {
        const [no, ps] = t.dataset.ordpay.split(":");
        await window.SP_API.patch(`/api/admin/orders/${encodeURIComponent(no)}`, { paymentStatus: ps });
        note(`${no} payment marked ${ps}`);
        await draw(state);
        return;
      }

      if (t.dataset.refund) {
        if (!confirm("Refund this transaction and cancel + restock the order?")) return;
        await window.SP_API.post(`/api/admin/payments/${t.dataset.refund}/refund`, {});
        note("Payment refunded and stock restored");
        await draw(state);
        return;
      }

      if (t.dataset.psave) {
        const id = t.dataset.psave;
        const price = Number(box.querySelector(`[data-pprice="${id}"]`).value);
        const mrp = Number(box.querySelector(`[data-pmrp="${id}"]`).value);
        const stock = Number(box.querySelector(`[data-pstock="${id}"]`).value);
        await window.SP_API.patch(`/api/admin/products/${id}`, { price, mrp, stock });
        await window.SP_APP.refreshBootstrap();
        note("Product updated");
        await draw(window.SP_APP.getState());
        return;
      }

      if (t.dataset.pimgdel) {
        const id = t.dataset.pimgdel;
        await window.SP_API.del(`/api/admin/products/${id}/image`);
        await window.SP_APP.refreshBootstrap();
        note("Product image removed");
        await draw(window.SP_APP.getState());
        return;
      }

      if (t.dataset.pdel) {
        const id = t.dataset.pdel;
        const pname = t.dataset.pname || "this product";
        if (!confirm(`Permanently delete "${pname}" from the store?`)) return;
        await window.SP_API.del(`/api/admin/products/${id}`);
        await window.SP_APP.refreshBootstrap();
        note(`Deleted ${pname}`);
        await draw(window.SP_APP.getState());
        return;
      }

      if (t.dataset.rdel) {
        await window.SP_API.del(`/api/admin/reviews/${t.dataset.rdel}`);
        await window.SP_APP.refreshBootstrap();
        note("Review removed");
        await draw(window.SP_APP.getState());
        return;
      }

      if (t.id === "ab-save") {
        const payload = {
          brand: {
            name: document.getElementById("ab-name").value.trim(),
            sub: document.getElementById("ab-sub").value.trim(),
            announcement: document.getElementById("ab-ann").value.trim()
          },
          hero: { title: document.getElementById("ab-hero").value.trim() },
          theme: {
            primary: document.getElementById("ab-primary").value,
            terra: document.getElementById("ab-terra").value,
            accent: document.getElementById("ab-gold").value,
            cream: document.getElementById("ab-cream").value
          }
        };
        await window.SP_API.patch("/api/admin/config", payload);
        await window.SP_APP.refreshBootstrap();
        note("Branding saved");
        await draw(window.SP_APP.getState());
        return;
      }

      if (t.id === "as-save") {
        await window.SP_API.patch("/api/admin/config", {
          shop: {
            taxRate: Number(document.getElementById("as-tax").value) || 0
          }
        });
        await window.SP_APP.refreshBootstrap();
        note("Settings saved");
      }
    } catch (err) {
      note(err.message || "Action failed", true);
    }
  });

  box.addEventListener("submit", async (e) => {
    if (e.target.id === "admEditProdForm") {
      e.preventDefault();
      const pid = e.target.dataset.pid;
      try {
        await window.SP_API.patch(`/api/admin/products/${pid}`, {
          name: document.getElementById("ep-name").value.trim(),
          category: document.getElementById("ep-cat").value,
          tagline: document.getElementById("ep-tag").value.trim(),
          badge: document.getElementById("ep-badge").value.trim(),
          variantLabel: document.getElementById("ep-label").value.trim(),
          stock: Number(document.getElementById("ep-stock").value),
          price: Number(document.getElementById("ep-price").value),
          mrp: Number(document.getElementById("ep-mrp").value),
          description: document.getElementById("ep-desc").value.trim(),
          notes: document.getElementById("ep-notes").value,
          ingredients: document.getElementById("ep-ing").value.trim(),
          usage: document.getElementById("ep-usage").value.trim(),
          storage: document.getElementById("ep-storage").value.trim(),
          packageEmail: document.getElementById("ep-email").value.trim(),
          deliveryEstimate: document.getElementById("ep-delivery").value.trim(),
          shippingFee: Number(document.getElementById("ep-ship").value),
          freeShippingAbove: Number(document.getElementById("ep-freeabove").value)
        });
        closeEditModal();
        await window.SP_APP.refreshBootstrap();
        note("All product details saved!");
        await draw(window.SP_APP.getState());
      } catch (err) {
        note(err.message || "Could not update product", true);
      }
      return;
    }

    if (e.target.id !== "admAddProd") return;
    e.preventDefault();
    try {
      await window.SP_API.post("/api/admin/products", {
        name: document.getElementById("np-name").value,
        category: document.getElementById("np-cat").value,
        variantLabel: document.getElementById("np-label").value,
        tagline: document.getElementById("np-tag").value,
        price: Number(document.getElementById("np-price").value),
        mrp: Number(document.getElementById("np-mrp").value),
        stock: Number(document.getElementById("np-stock").value),
        description: document.getElementById("np-desc").value,
        notes: document.getElementById("np-notes").value,
        ingredients: document.getElementById("np-ing").value,
        usage: document.getElementById("np-usage").value,
        storage: document.getElementById("np-storage").value,
        packageEmail: document.getElementById("np-email").value,
        deliveryEstimate: document.getElementById("np-delivery").value,
        shippingFee: Number(document.getElementById("np-ship").value),
        freeShippingAbove: Number(document.getElementById("np-freeabove").value),
        imageData: newProdImageData || null
      });
      newProdImageData = null;
      await window.SP_APP.refreshBootstrap();
      note("New product added!");
      await draw(window.SP_APP.getState());
    } catch (err) {
      note(err.message || "Could not add product", true);
    }
  });

  window.SP_ADMIN = { draw, hide };
})();
