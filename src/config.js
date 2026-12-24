"use strict";

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const os = require("node:os");
const ROOT_DIR = path.resolve(__dirname, "..");
const IS_VERCEL = Boolean(process.env.VERCEL);
const DATA_DIR = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : (IS_VERCEL ? path.join(os.tmpdir(), "suras-data") : path.join(ROOT_DIR, "data"));
const PUBLIC_DIR = path.join(ROOT_DIR, "public");
const UPLOADS_DIR = process.env.UPLOADS_DIR
  ? path.resolve(process.env.UPLOADS_DIR)
  : (IS_VERCEL ? path.join(os.tmpdir(), "suras-uploads") : path.join(PUBLIC_DIR, "uploads"));

function loadDotEnv() {
  const envPath = path.join(ROOT_DIR, ".env");
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, "utf8").split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!(key in process.env)) {
      process.env[key] = val;
    }
  }
}

loadDotEnv();
if (!IS_VERCEL) {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  } catch {}
} else {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  } catch {}
}

function loadOrCreateSecrets() {
  // On serverless (Vercel), prefer explicit env vars so secrets stay stable across cold starts.
  if (process.env.SESSION_SECRET && process.env.PAYMENT_SECRET) {
    return {
      sessionSecret: process.env.SESSION_SECRET,
      paymentSecret: process.env.PAYMENT_SECRET
    };
  }
  const secretsFile = path.join(DATA_DIR, ".secrets.json");
  let saved = {};
  try {
    if (fs.existsSync(secretsFile)) {
      saved = JSON.parse(fs.readFileSync(secretsFile, "utf8")) || {};
    }
  } catch {
    saved = {};
  }
  let changed = false;
  if (!saved.sessionSecret) {
    saved.sessionSecret = crypto.randomBytes(32).toString("hex");
    changed = true;
  }
  if (!saved.paymentSecret) {
    saved.paymentSecret = crypto.randomBytes(32).toString("hex");
    changed = true;
  }
  if (changed && !IS_VERCEL) {
    try {
      fs.writeFileSync(secretsFile, JSON.stringify(saved, null, 2), { mode: 0o600 });
    } catch {}
  }
  return saved;
}

const secrets = loadOrCreateSecrets();

// Support standard DATABASE_URL plus Vercel's Supabase Marketplace env var names.
const DATABASE_URL = (
  process.env.DATABASE_URL ||
  process.env.POSTGRES_URL ||
  process.env.POSTGRES_PRISMA_URL ||
  process.env.SUPABASE_DB_URL ||
  process.env.POSTGRES_URL_NON_POOLING ||
  ""
).trim();

const SUPABASE_URL = (
  process.env.SUPABASE_URL ||
  process.env.NEXT_PUBLIC_SUPABASE_URL ||
  ""
).trim();

const SUPABASE_SERVICE_KEY = (
  process.env.SUPABASE_SECRET_KEY ||
  process.env.SUPABASE_SERVICE_ROLE_KEY ||
  ""
).trim();

const IS_PROD = process.env.NODE_ENV === "production" || IS_VERCEL;

module.exports = {
  ROOT_DIR,
  DATA_DIR,
  PUBLIC_DIR,
  UPLOADS_DIR,
  IS_VERCEL,
  DB_PATH: path.join(DATA_DIR, "store.db"),
  DATABASE_URL,
  DB_MODE: DATABASE_URL ? "postgres" : "sqlite",
  PG_SSL_REJECT_UNAUTHORIZED: String(process.env.PG_SSL_REJECT_UNAUTHORIZED || "false").toLowerCase() === "true",
  SUPABASE_URL,
  SUPABASE_SERVICE_KEY,
  SUPABASE_STORAGE_BUCKET: (process.env.SUPABASE_STORAGE_BUCKET || "product-images").trim(),
  PORT: Math.max(1, Math.min(65535, Number(process.env.PORT) || 3000)),
  HOST: process.env.HOST || ((process.env.RAILWAY_ENVIRONMENT || process.env.RENDER || process.env.FLY_APP_NAME || IS_PROD) ? "0.0.0.0" : "127.0.0.1"),
  IS_PROD,
  SESSION_SECRET: process.env.SESSION_SECRET || secrets.sessionSecret,
  PAYMENT_SECRET: process.env.PAYMENT_SECRET || secrets.paymentSecret,
  SESSION_TTL_MS: 7 * 24 * 60 * 60 * 1000, // 7 days
  PAYMENT_PROVIDER: (process.env.PAYMENT_PROVIDER || "sandbox").toLowerCase() === "razorpay"
    && process.env.RAZORPAY_KEY_ID
    && process.env.RAZORPAY_KEY_SECRET
    ? "razorpay"
    : "sandbox",
  RAZORPAY_KEY_ID: process.env.RAZORPAY_KEY_ID || "",
  RAZORPAY_KEY_SECRET: process.env.RAZORPAY_KEY_SECRET || "",
  RAZORPAY_WEBHOOK_SECRET: process.env.RAZORPAY_WEBHOOK_SECRET || "",
  COOKIE_NAME: "eh_session",
  MAX_BODY_BYTES: 64 * 1024, // 64 KB
  MAX_IMAGE_BYTES: IS_VERCEL ? 3 * 1024 * 1024 : 5 * 1024 * 1024, // Vercel request body limit is 4.5 MB
  MAX_UPLOAD_BODY_BYTES: IS_VERCEL ? 4400 * 1024 : 8 * 1024 * 1024
};
