import { limiter } from "../security/backoff";
import { getSubtle, randomBytes } from "./crypto-guard";
import { timingSafeEqualStrings as timingSafeEqual } from "./crypto/constant-time";
/**
 * Device-local password check for the profile. Only a salted PBKDF2 hash is kept; it is a gate on this browser profile's UI,
 * not encryption and not an account: the saved data is readable in localStorage regardless. Only the Lock feature in Settings
 * (src/lib/vault.ts) encrypts it. Copy that mentions this password must say so. Failed attempts are rate-limited.
 */
/** Words attackers try first, with or without digits and symbols around them. */
const COMMON = ["password", "passw0rd", "qwerty", "letmein", "iloveyou", "welcome", "admin", "changeme", "overbill", "123456", "abcdef"];
/** Returns why a long enough password is still easy to guess, or null. Checked on this device: nothing is sent to a breach service. */
export function guessablePassword(pw: string, email: string, name: string): string | null {
  const flat = pw.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (COMMON.some((c) => flat.startsWith(c))) return "That password starts with a very common word. Try a few unrelated words.";
  const mail = email.split("@")[0]?.toLowerCase().replace(/[^a-z0-9]/g, "") ?? "";
  if (mail.length >= 4 && flat.includes(mail)) return "Don’t use your email name in your password.";
  const first = name.trim().split(/\s+/)[0]?.toLowerCase().replace(/[^a-z0-9]/g, "") ?? "";
  if (first.length >= 4 && flat.includes(first)) return "Don’t use your name in your password.";
  return null;
}
const KEY = "overbill:pw";
const FAIL = "overbill:pw-fail";
const ITER = 600_000; // new passwords; a stored hash keeps the count it was made with (field `i`), older ones used 310,000
const LEGACY_ITER = 310_000;
const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
async function hash(pw: string, salt: Uint8Array, iterations = ITER): Promise<string> {
  const subtle = getSubtle();
  const bytes = new TextEncoder().encode(pw);
  let base: CryptoKey;
  try { base = await subtle.importKey("raw", bytes, "PBKDF2", false, ["deriveBits"]); } finally { bytes.fill(0); }
  return b64(new Uint8Array(await subtle.deriveBits({ name: "PBKDF2", salt: salt as BufferSource, iterations, hash: "SHA-256" }, base, 256)));
}
export const hasPassword = () => { try { return localStorage.getItem(KEY) !== null; } catch { return false; } };
export async function setPassword(pw: string): Promise<void> {
  const salt = randomBytes(16);
  localStorage.setItem(KEY, JSON.stringify({ salt: b64(salt), i: ITER, h: await hash(pw, salt) }));
  localStorage.removeItem(FAIL);
}
/** Seconds the person must still wait after repeated failures (0 = may try). */
const failures = limiter(FAIL);
export const waitSeconds = (): number => failures.wait();
export async function verifyPassword(pw: string): Promise<boolean> {
  if (waitSeconds() > 0) return false;
  let ok = false;
  try { const s = JSON.parse(localStorage.getItem(KEY) ?? "null") as { salt: string; h: string; i?: number } | null; ok = !!s && timingSafeEqual(await hash(pw, unb64(s.salt), s.i === ITER ? ITER : LEGACY_ITER), s.h); } catch { ok = false; }
  if (ok) failures.reset(); else failures.fail();
  return ok;
}
