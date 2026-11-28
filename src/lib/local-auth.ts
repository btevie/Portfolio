/**
 * Device-local password check for the profile. Only a salted PBKDF2 hash is kept; it is a gate on this browser profile's UI,
 * not encryption (the Lock feature in Settings encrypts the data). Failed attempts are rate-limited.
 */
const KEY = "overbill:pw";
const FAIL = "overbill:pw-fail";
const ITER = 600_000; // new passwords; a stored hash keeps the count it was made with (field `i`), older ones used 310,000
const LEGACY_ITER = 310_000;
const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
async function hash(pw: string, salt: Uint8Array, iterations = ITER): Promise<string> {
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(pw), "PBKDF2", false, ["deriveBits"]);
  return b64(new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", salt: salt as BufferSource, iterations, hash: "SHA-256" }, base, 256)));
}
/** Compares without stopping at the first differing character. */
function timingSafeEqual(a: string, b: string): boolean {
  let d = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) d |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return d === 0;
}
export const hasPassword = () => { try { return localStorage.getItem(KEY) !== null; } catch { return false; } };
export async function setPassword(pw: string): Promise<void> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  localStorage.setItem(KEY, JSON.stringify({ salt: b64(salt), i: ITER, h: await hash(pw, salt) }));
  localStorage.removeItem(FAIL);
}
/** Seconds the person must still wait after repeated failures (0 = may try). */
export function waitSeconds(): number {
  try { const f = JSON.parse(localStorage.getItem(FAIL) ?? "{}") as { n?: number; t?: number }; const n = f.n ?? 0; if (n < 3) return 0; return Math.max(0, Math.ceil(((f.t ?? 0) + Math.min(2 ** (n - 3), 300) * 1000 - Date.now()) / 1000)); } catch { return 0; }
}
export async function verifyPassword(pw: string): Promise<boolean> {
  if (waitSeconds() > 0) return false;
  let ok = false;
  try { const s = JSON.parse(localStorage.getItem(KEY) ?? "null") as { salt: string; h: string; i?: number } | null; ok = !!s && timingSafeEqual(await hash(pw, unb64(s.salt), s.i === ITER ? ITER : LEGACY_ITER), s.h); } catch { ok = false; }
  try {
    if (ok) localStorage.removeItem(FAIL);
    else { const f = JSON.parse(localStorage.getItem(FAIL) ?? "{}") as { n?: number }; localStorage.setItem(FAIL, JSON.stringify({ n: (f.n ?? 0) + 1, t: Date.now() })); }
  } catch { /* ignore */ }
  return ok;
}
