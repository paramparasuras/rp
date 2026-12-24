"use strict";

const crypto = require("node:crypto");
const { PAYMENT_PROVIDER, PAYMENT_SECRET, RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, RAZORPAY_WEBHOOK_SECRET } = require("./config");

function luhnCheck(number) {
  const digits = String(number || "").replace(/\D/g, "");
  if (digits.length < 13 || digits.length > 19) return false;
  let sum = 0;
  let shouldDouble = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let digit = Number(digits[i]);
    if (shouldDouble) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
    shouldDouble = !shouldDouble;
  }
  return sum % 10 === 0;
}

function maskCard(number) {
  const digits = String(number || "").replace(/\D/g, "");
  const last4 = digits.slice(-4);
  let brand = "Card";
  if (/^4/.test(digits)) brand = "Visa";
  else if (/^5[1-5]/.test(digits) || /^2[2-7]/.test(digits)) brand = "Mastercard";
  else if (/^(60|65|81|82|508)/.test(digits)) brand = "RuPay";
  else if (/^3[47]/.test(digits)) brand = "Amex";
  return `${brand} •••• ${last4}`;
}

function maskUpi(upiId) {
  const clean = String(upiId || "").trim().toLowerCase();
  const [user, handle] = clean.split("@");
  if (!user || !handle) return "UPI";
  const prefix = user.slice(0, 2);
  return `${prefix}•••@${handle}`;
}

function isValidUpi(upiId) {
  return /^[a-zA-Z0-9._-]{2,64}@[a-zA-Z][a-zA-Z0-9]{1,30}$/.test(String(upiId || "").trim());
}

function computeSignature(gatewayOrderId, gatewayPaymentId, secret = null) {
  const key = secret || (PAYMENT_PROVIDER === "razorpay" ? RAZORPAY_KEY_SECRET : PAYMENT_SECRET);
  return crypto
    .createHmac("sha256", key)
    .update(`${gatewayOrderId}|${gatewayPaymentId}`)
    .digest("hex");
}

function safeEqualHex(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function verifySignature(gatewayOrderId, gatewayPaymentId, signature) {
  const expected = computeSignature(gatewayOrderId, gatewayPaymentId);
  return safeEqualHex(expected, String(signature || ""));
}

function verifyWebhookSignature(rawBody, signatureHeader) {
  const secret = RAZORPAY_WEBHOOK_SECRET || PAYMENT_SECRET;
  const expected = crypto.createHmac("sha256", secret).update(rawBody).digest("hex");
  return safeEqualHex(expected, String(signatureHeader || ""));
}

async function createGatewayOrder({ orderNo, amountInr }) {
  const amountPaise = Math.round(Number(amountInr) * 100);
  if (PAYMENT_PROVIDER === "razorpay") {
    const auth = Buffer.from(`${RAZORPAY_KEY_ID}:${RAZORPAY_KEY_SECRET}`).toString("base64");
    const res = await fetch("https://api.razorpay.com/v1/orders", {
      method: "POST",
      headers: {
        Authorization: `Basic ${auth}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        amount: amountPaise,
        currency: "INR",
        receipt: orderNo
      })
    });
    if (!res.ok) {
      throw new Error("Unable to initialize Razorpay payment order.");
    }
    const data = await res.json();
    return {
      provider: "razorpay",
      gatewayOrderId: data.id,
      amount: amountInr,
      amountPaise,
      currency: "INR",
      keyId: RAZORPAY_KEY_ID
    };
  }

  // Built-in signed sandbox payment gateway
  const gatewayOrderId = "sp_ord_" + crypto.randomBytes(8).toString("hex");
  return {
    provider: "sandbox",
    gatewayOrderId,
    amount: amountInr,
    amountPaise,
    currency: "INR",
    keyId: "sp_sandbox_public"
  };
}

function simulateSandboxPayment({ gatewayOrderId, method, details = {}, outcome = "success" }) {
  const paymentId = "sp_pay_" + crypto.randomBytes(8).toString("hex");
  let methodDetail = "";

  if (method === "upi") {
    if (!isValidUpi(details.upiId)) {
      return { error: "Enter a valid UPI ID (e.g. name@okaxis)." };
    }
    methodDetail = maskUpi(details.upiId);
  } else if (method === "card") {
    const rawNum = String(details.cardNumber || "").replace(/\D/g, "");
    const expiry = String(details.expiry || "").trim();
    const cvv = String(details.cvv || "").replace(/\D/g, "");
    const holder = String(details.holder || "").trim();
    if (holder.length < 2) return { error: "Enter the cardholder name." };
    if (!luhnCheck(rawNum)) return { error: "Enter a valid card number (Luhn check failed)." };
    const m = /^(\d{2})\/(\d{2})$/.exec(expiry);
    if (!m) return { error: "Enter expiry as MM/YY." };
    const month = Number(m[1]);
    const year = 2000 + Number(m[2]);
    const now = new Date();
    if (month < 1 || month > 12 || year < now.getFullYear() || (year === now.getFullYear() && month < now.getMonth() + 1)) {
      return { error: "Card appears to be expired." };
    }
    if (cvv.length < 3 || cvv.length > 4) return { error: "Enter a valid 3 or 4 digit CVV." };
    // Full card number & CVV are NEVER stored or returned!
    methodDetail = maskCard(rawNum);
  } else if (method === "netbanking") {
    const allowedBanks = ["SBI", "HDFC Bank", "ICICI Bank", "Axis Bank", "Kotak Mahindra", "Bank of Baroda", "PNB"];
    if (!allowedBanks.includes(details.bank)) {
      return { error: "Select a supported bank." };
    }
    methodDetail = details.bank;
  } else if (method === "wallet") {
    const allowedWallets = ["Paytm Wallet", "PhonePe Wallet", "Amazon Pay", "MobiKwik"];
    if (!allowedWallets.includes(details.wallet)) {
      return { error: "Select a supported wallet." };
    }
    methodDetail = details.wallet;
  } else {
    return { error: "Unsupported payment method." };
  }

  if (outcome === "decline") {
    return {
      declined: true,
      paymentId,
      method,
      methodDetail,
      error: "Payment was declined by the issuing bank (sandbox simulation). You can retry."
    };
  }

  const signature = computeSignature(gatewayOrderId, paymentId, PAYMENT_SECRET);
  return {
    paymentId,
    signature,
    method,
    methodDetail
  };
}

module.exports = {
  PAYMENT_PROVIDER,
  luhnCheck,
  maskCard,
  maskUpi,
  isValidUpi,
  verifySignature,
  verifyWebhookSignature,
  createGatewayOrder,
  simulateSandboxPayment
};
