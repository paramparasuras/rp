(() => {
  "use strict";

  const modal = document.getElementById("pgModal");
  const bodyEl = document.getElementById("pgBody");
  const orderNoEl = document.getElementById("pgOrderNo");
  const amountEl = document.getElementById("pgAmount");
  const subEl = document.getElementById("pgSub");
  const cancelBtn = document.getElementById("pgCancelBtn");

  const esc = (s) =>
    String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const inr = (n) => "₹" + Number(n || 0).toLocaleString("en-IN");

  let activePromise = null;
  let current = null;
  let method = "upi";

  function fakeQrSvg(orderNo) {
    // Decorative deterministic QR-like matrix for sandbox UPI preview
    let rects = "";
    let seed = 0;
    for (let i = 0; i < orderNo.length; i++) seed = (seed * 31 + orderNo.charCodeAt(i)) % 99991;
    const size = 15;
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        const corner = (r < 4 && c < 4) || (r < 4 && c >= size - 4) || (r >= size - 4 && c < 4);
        seed = (seed * 1103515245 + 12345) & 0x7fffffff;
        if (corner || (seed % 3 === 0)) {
          rects += `<rect x="${c * 8 + 8}" y="${r * 8 + 8}" width="7" height="7" fill="#231815"/>`;
        }
      }
    }
    return `<svg width="136" height="136" viewBox="0 0 136 136" aria-label="Sandbox UPI QR">${rects}</svg>`;
  }

  function renderGateway() {
    if (!current) return;
    const isSandbox = current.payment.provider === "sandbox";
    subEl.textContent = isSandbox ? "Sandbox Payment Gateway (HMAC Signed)" : "Razorpay Secured Checkout";

    const tabs = [
      ["upi", "UPI"],
      ["card", "Card"],
      ["netbanking", "NetBank"],
      ["wallet", "Wallet"]
    ];

    let formHtml = "";
    if (method === "upi") {
      formHtml = `
        <div class="field">
          <label for="pg-upi">UPI ID</label>
          <input id="pg-upi" placeholder="yourname@okaxis" value="customer@okicici" autocomplete="off" />
        </div>
        <div class="pg-qr-box">
          ${fakeQrSvg(current.order.order_no)}
          <small class="muted" style="margin-top:4px">Scan &amp; pay ${inr(current.order.total)} (sandbox demo QR)</small>
        </div>`;
    } else if (method === "card") {
      formHtml = `
        <div class="field">
          <label for="pg-holder">Cardholder Name</label>
          <input id="pg-holder" placeholder="Name on card" value="${esc(current.order.customer_name)}" autocomplete="off" />
        </div>
        <div class="field" style="margin-top:8px">
          <label for="pg-num">Card Number (Luhn checked, never stored)</label>
          <input id="pg-num" inputmode="numeric" maxlength="19" placeholder="4242 4242 4242 4242" autocomplete="off" />
        </div>
        <div class="form-grid" style="margin-top:8px">
          <div class="field">
            <label for="pg-exp">Expiry (MM/YY)</label>
            <input id="pg-exp" maxlength="5" placeholder="12/29" autocomplete="off" />
          </div>
          <div class="field">
            <label for="pg-cvv">CVV</label>
            <input id="pg-cvv" type="password" inputmode="numeric" maxlength="4" placeholder="123" autocomplete="off" />
          </div>
        </div>`;
    } else if (method === "netbanking") {
      const banks = ["SBI", "HDFC Bank", "ICICI Bank", "Axis Bank", "Kotak Mahindra", "Bank of Baroda", "PNB"];
      formHtml = `
        <div class="field">
          <label for="pg-bank">Select Bank</label>
          <select id="pg-bank">${banks.map((b) => `<option>${esc(b)}</option>`).join("")}</select>
        </div>`;
    } else {
      const wallets = ["Paytm Wallet", "PhonePe Wallet", "Amazon Pay", "MobiKwik"];
      formHtml = `
        <div class="field">
          <label for="pg-wallet">Select Wallet</label>
          <select id="pg-wallet">${wallets.map((w) => `<option>${esc(w)}</option>`).join("")}</select>
        </div>`;
    }

    bodyEl.innerHTML = `
      ${isSandbox ? `<div class="pg-sandbox-tag"><strong>Test Mode Active:</strong> No real money is charged. Server validates your payment method, signs with HMAC-SHA256, and verifies before marking the order Paid.</div>` : ""}
      <div class="pg-tabs">
        ${tabs.map(([k, l]) => `<button type="button" class="${method === k ? "on" : ""}" data-pgtab="${k}">${l}</button>`).join("")}
      </div>
      <div id="pgFields">${formHtml}</div>
      <div class="err" id="pgErr" style="margin-top:8px"></div>
      <div class="pg-actions">
        <button type="button" class="btn btn-primary btn-block" id="pgPayBtn">Pay ${inr(current.order.total)}</button>
        ${isSandbox ? `<button type="button" class="btn btn-danger btn-block" id="pgDeclineBtn">Simulate Declined Payment</button>` : ""}
      </div>
    `;
  }

  function showStatus(title, subtitle, ok = true) {
    bodyEl.innerHTML = `
      <div style="text-align:center;padding:24px 10px">
        ${ok === "spin"
          ? `<div class="spin" style="margin:10px auto 16px"></div>`
          : `<div class="tick" style="width:54px;height:54px;font-size:24px;margin-bottom:12px">${ok ? "✓" : "!"}</div>`}
        <h3 style="color:${ok === false ? "var(--danger)" : "var(--green)"};margin-bottom:6px">${esc(title)}</h3>
        <p class="muted" style="margin:0">${esc(subtitle)}</p>
      </div>`;
  }

  function collectDetails() {
    if (method === "upi") {
      return { upiId: (document.getElementById("pg-upi") || {}).value || "" };
    }
    if (method === "card") {
      return {
        holder: (document.getElementById("pg-holder") || {}).value || "",
        cardNumber: (document.getElementById("pg-num") || {}).value || "",
        expiry: (document.getElementById("pg-exp") || {}).value || "",
        cvv: (document.getElementById("pg-cvv") || {}).value || ""
      };
    }
    if (method === "netbanking") {
      return { bank: (document.getElementById("pg-bank") || {}).value || "" };
    }
    return { wallet: (document.getElementById("pg-wallet") || {}).value || "" };
  }

  async function processPayment(outcome) {
    const errEl = document.getElementById("pgErr");
    if (errEl) errEl.textContent = "";
    const details = collectDetails();

    const btn = document.getElementById("pgPayBtn");
    const decBtn = document.getElementById("pgDeclineBtn");
    if (btn) btn.disabled = true;
    if (decBtn) decBtn.disabled = true;

    try {
      const auth = await window.SP_API.post("/api/payments/sandbox/authorize", {
        gatewayOrderId: current.payment.gatewayOrderId,
        method,
        details,
        outcome
      });

      showStatus("Verifying signature…", "Confirming HMAC-SHA256 payment proof with the server.", "spin");
      await new Promise((r) => setTimeout(r, 450));

      const verified = await window.SP_API.post("/api/payments/verify", {
        gatewayOrderId: auth.gatewayOrderId,
        gatewayPaymentId: auth.gatewayPaymentId,
        signature: auth.signature,
        method: auth.method,
        methodDetail: auth.methodDetail
      });

      showStatus("Payment Confirmed!", `Verified ${auth.methodDetail} · Ref ${auth.gatewayPaymentId}`, true);
      await new Promise((r) => setTimeout(r, 700));
      finish({ ok: true, order: verified.order });
    } catch (err) {
      renderGateway();
      const afterErr = document.getElementById("pgErr");
      if (afterErr) afterErr.textContent = err.message || "Payment failed.";
    }
  }

  function finish(result) {
    modal.hidden = true;
    document.body.style.overflow = "";
    const resolve = activePromise;
    activePromise = null;
    current = null;
    if (resolve) resolve(result);
  }

  modal.addEventListener("click", (e) => {
    const tab = e.target.closest("[data-pgtab]");
    if (tab) {
      method = tab.dataset.pgtab;
      renderGateway();
      return;
    }
    if (e.target.closest("#pgPayBtn")) {
      processPayment("success");
      return;
    }
    if (e.target.closest("#pgDeclineBtn")) {
      processPayment("decline");
    }
  });

  modal.addEventListener("input", (e) => {
    if (e.target.id === "pg-num") {
      const d = e.target.value.replace(/\D/g, "").slice(0, 16);
      e.target.value = d.replace(/(.{4})/g, "$1 ").trim();
    } else if (e.target.id === "pg-exp") {
      const d = e.target.value.replace(/\D/g, "").slice(0, 4);
      e.target.value = d.length > 2 ? d.slice(0, 2) + "/" + d.slice(2) : d;
    }
  });

  cancelBtn.addEventListener("click", () => {
    if (!current) return finish({ ok: false, cancelled: true });
    finish({ ok: false, cancelled: true, order: current.order });
  });

  window.SP_PAYMENT_UI = {
    open(order, payment) {
      current = { order, payment };
      method = "upi";
      orderNoEl.textContent = order.order_no;
      amountEl.textContent = inr(order.total);
      modal.hidden = false;
      document.body.style.overflow = "hidden";
      renderGateway();
      return new Promise((resolve) => { activePromise = resolve; });
    }
  };
})();
