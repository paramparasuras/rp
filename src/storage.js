"use strict";

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const cfgEnv = require("./config");

function detectImageType(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47
      && buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a) {
    return { mime: "image/png", ext: "png" };
  }
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { mime: "image/jpeg", ext: "jpg" };
  }
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38
      && (buf[4] === 0x37 || buf[4] === 0x39) && buf[5] === 0x61) {
    return { mime: "image/gif", ext: "gif" };
  }
  if (buf.subarray(0, 4).toString("ascii") === "RIFF" && buf.subarray(8, 12).toString("ascii") === "WEBP") {
    return { mime: "image/webp", ext: "webp" };
  }
  return null;
}

function getStorageMode() {
  if (cfgEnv.SUPABASE_URL && cfgEnv.SUPABASE_SERVICE_KEY) return "supabase-storage";
  if (cfgEnv.IS_VERCEL) return "inline-db";
  return "local-disk";
}

function parseValidatedImage(dataUrl) {
  if (typeof dataUrl !== "string") {
    throw Object.assign(new Error("No image file provided."), { status: 400 });
  }
  const m = /^data:(image\/(?:png|jpeg|jpg|webp|gif));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl.trim());
  if (!m) {
    throw Object.assign(new Error("Only PNG, JPEG, WebP, or GIF images are allowed (no SVG/HTML)."), { status: 400 });
  }
  const buf = Buffer.from(m[2], "base64");
  if (buf.length === 0 || buf.length > cfgEnv.MAX_IMAGE_BYTES) {
    throw Object.assign(new Error(`Image must be smaller than ${Math.round(cfgEnv.MAX_IMAGE_BYTES / (1024 * 1024))} MB.`), { status: 400 });
  }
  const detected = detectImageType(buf);
  if (!detected) {
    throw Object.assign(new Error("File content does not match a valid PNG, JPEG, WebP, or GIF image."), { status: 400 });
  }
  return { buf, detected, base64: m[2] };
}

function getSupabasePublicPrefix() {
  if (!cfgEnv.SUPABASE_URL) return "";
  const base = cfgEnv.SUPABASE_URL.replace(/\/+$/, "");
  return `${base}/storage/v1/object/public/${cfgEnv.SUPABASE_STORAGE_BUCKET}/`;
}

async function saveUploadedImage(dataUrl) {
  const { buf, detected, base64 } = parseValidatedImage(dataUrl);
  const mode = getStorageMode();
  const filename = `prod-${crypto.randomBytes(12).toString("hex")}.${detected.ext}`;

  if (mode === "supabase-storage") {
    const base = cfgEnv.SUPABASE_URL.replace(/\/+$/, "");
    const uploadUrl = `${base}/storage/v1/object/${cfgEnv.SUPABASE_STORAGE_BUCKET}/${filename}`;
    const res = await fetch(uploadUrl, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${cfgEnv.SUPABASE_SERVICE_KEY}`,
        apikey: cfgEnv.SUPABASE_SERVICE_KEY,
        "Content-Type": detected.mime,
        "x-upsert": "true",
        "cache-control": "3600"
      },
      body: buf
    });
    if (!res.ok) {
      const msg = await res.text().catch(() => "");
      throw Object.assign(
        new Error(`Supabase Storage upload failed (${res.status}). Ensure bucket "${cfgEnv.SUPABASE_STORAGE_BUCKET}" exists and is public. ${msg.slice(0, 140)}`),
        { status: 502 }
      );
    }
    return `${base}/storage/v1/object/public/${cfgEnv.SUPABASE_STORAGE_BUCKET}/${filename}`;
  }

  // On Vercel without Supabase Storage configured, store validated data URI directly in Postgres
  // so images survive serverless cold starts instead of disappearing in /tmp.
  if (mode === "inline-db") {
    if (buf.length > 2 * 1024 * 1024) {
      throw Object.assign(
        new Error("Without Supabase Storage configured, images on Vercel must be under 2 MB. Configure SUPABASE_URL & SUPABASE_SECRET_KEY for larger files."),
        { status: 400 }
      );
    }
    return `data:${detected.mime};base64,${base64}`;
  }

  fs.mkdirSync(cfgEnv.UPLOADS_DIR, { recursive: true });
  const fullPath = path.join(cfgEnv.UPLOADS_DIR, filename);
  fs.writeFileSync(fullPath, buf);
  return `/uploads/${filename}`;
}

async function deleteUploadedImage(imageUrl) {
  if (typeof imageUrl !== "string" || !imageUrl) return;
  if (imageUrl.startsWith("data:")) return;

  const prefix = getSupabasePublicPrefix();
  if (prefix && imageUrl.startsWith(prefix) && cfgEnv.SUPABASE_SERVICE_KEY) {
    const filename = path.basename(imageUrl.slice(prefix.length));
    const base = cfgEnv.SUPABASE_URL.replace(/\/+$/, "");
    const delUrl = `${base}/storage/v1/object/${cfgEnv.SUPABASE_STORAGE_BUCKET}/${encodeURIComponent(filename)}`;
    try {
      await fetch(delUrl, {
        method: "DELETE",
        headers: {
          Authorization: `Bearer ${cfgEnv.SUPABASE_SERVICE_KEY}`,
          apikey: cfgEnv.SUPABASE_SERVICE_KEY
        }
      });
    } catch {}
    return;
  }

  if (imageUrl.startsWith("/uploads/")) {
    const baseName = path.basename(imageUrl);
    const fullPath = path.resolve(cfgEnv.UPLOADS_DIR, baseName);
    if (!fullPath.startsWith(cfgEnv.UPLOADS_DIR + path.sep)) return;
    try {
      if (fs.existsSync(fullPath)) fs.unlinkSync(fullPath);
    } catch {}
  }
}

module.exports = {
  getStorageMode,
  saveUploadedImage,
  deleteUploadedImage
};
