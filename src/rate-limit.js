"use strict";

class RateLimiter {
  constructor() {
    this.buckets = new Map();
    this.cleanupTimer = setInterval(() => this.cleanup(), 60 * 1000);
    if (typeof this.cleanupTimer.unref === "function") this.cleanupTimer.unref();
  }

  check(key, limit, windowMs) {
    const now = Date.now();
    let entry = this.buckets.get(key);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + windowMs };
      this.buckets.set(key, entry);
    }
    entry.count += 1;
    const remaining = Math.max(0, limit - entry.count);
    const retryAfterSec = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
    return {
      allowed: entry.count <= limit,
      remaining,
      retryAfterSec
    };
  }

  reset(key) {
    this.buckets.delete(key);
  }

  cleanup() {
    const now = Date.now();
    for (const [key, entry] of this.buckets.entries()) {
      if (entry.resetAt <= now) this.buckets.delete(key);
    }
  }
}

module.exports = { RateLimiter };
