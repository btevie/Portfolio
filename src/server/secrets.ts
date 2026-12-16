import { createHmac, hkdfSync, randomBytes, createCipheriv, createDecipheriv } from "node:crypto";
import { secretProblem } from "./config";

/**
 * One master secret, from OVERBILL_AUTH_SECRET only: there is no generated or built-in stand-in. Every other key is derived from
 * it with HKDF, one per purpose, so a leak of one purpose (say the IP hashes) never reveals another. The password pepper is one
 * of these keys and is never stored: a database copy without the secret cannot verify passwords or open 2FA secrets.
 */
let master: Buffer | null = null;
function masterKey(): Buffer {
  if (master) return master;
  const env = process.env.OVERBILL_AUTH_SECRET;
  const problem = secretProblem(env);
  if (problem) throw new Error(problem);
  return (master = Buffer.from(env!, "utf8"));
}

const derive = (secret: Buffer | string, purpose: string): Buffer => Buffer.from(hkdfSync("sha256", secret, Buffer.alloc(0), `overbill|${purpose}`, 32));
const cache = new Map<string, Buffer>();
export function purposeKey(purpose: string): Buffer {
  let k = cache.get(purpose);
  if (!k) { k = derive(masterKey(), purpose); cache.set(purpose, k); }
  return k;
}
/**
 * Rotation: move the old secret to OVERBILL_AUTH_SECRET_PREVIOUS and set a new OVERBILL_AUTH_SECRET. Stored passwords, 2FA seeds and
 * recovery codes made under the old one keep working while it is set. Passwords and seeds move to the new key at the next sign-in;
 * the keys behind recovery codes move at the first request to the login server, so make one request before removing the old secret.
 */
const previousKey = (purpose: string): Buffer | null => {
  const old = process.env.OVERBILL_AUTH_SECRET_PREVIOUS;
  return old && old.length >= 32 ? derive(old, purpose) : null;
};
/** One purpose's key under the retiring secret, or null when there is none. */
export const previousPurposeKey = previousKey;
const mac = (key: Buffer, value: string) => createHmac("sha256", key).update(value).digest("base64url");

/** Keyed hash for tokens, recovery codes, IPs and user agents. Not reversible, and useless without the secret. */
export const keyed = (purpose: string, value: string): string => mac(purposeKey(purpose), value);
/** The same hash under the secret being retired, or null when there is none. */
export const previousKeyed = (purpose: string, value: string): string | null => { const k = previousKey(purpose); return k && mac(k, value); };

/** AES-256-GCM for small secrets at rest (the 2FA seed). Output is `iv.tag.data` in base64url. */
export function seal(plain: string, aad: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", purposeKey("seal"), iv); c.setAAD(Buffer.from(aad));
  const data = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return [iv, c.getAuthTag(), data].map((b) => b.toString("base64url")).join(".");
}
function openWith(key: Buffer | null, sealed: string, aad: string): string | null {
  if (!key) return null;
  try {
    const [iv, tag, data] = sealed.split(".").map((p) => Buffer.from(p, "base64url"));
    const d = createDecipheriv("aes-256-gcm", key, iv); d.setAAD(Buffer.from(aad)); d.setAuthTag(tag);
    return Buffer.concat([d.update(data), d.final()]).toString("utf8");
  } catch { return null; }
}
export const open = (sealed: string, aad: string): string | null => openWith(purposeKey("seal"), sealed, aad) ?? openWith(previousKey("seal"), sealed, aad);
/** True when `sealed` still needs the retiring secret, so it should be sealed again. */
export const sealedWithPrevious = (sealed: string, aad: string): boolean => openWith(purposeKey("seal"), sealed, aad) === null && openWith(previousKey("seal"), sealed, aad) !== null;
