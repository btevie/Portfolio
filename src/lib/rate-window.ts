/** In-memory fixed-window limiter for local-only routes that have no database. Resets when the server restarts. */
export function makeLimiter(limit: number, windowMs: number, now: () => number = Date.now) {
  let n = 0, resetAt = 0;
  return (): { ok: true } | { ok: false; retryAfter: number } => {
    const t = now();
    if (t >= resetAt) { n = 0; resetAt = t + windowMs; }
    if (n >= limit) return { ok: false, retryAfter: Math.max(1, Math.ceil((resetAt - t) / 1000)) };
    n++;
    return { ok: true };
  };
}
