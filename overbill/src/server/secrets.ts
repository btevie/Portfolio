import { createHmac, hkdfSync, randomBytes, createCipheriv, createDecipheriv } from "node:crypto";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { DATA_DIR } from "./db";
import { mkdirSync } from "node:fs";

/**
 * One 256-bit master secret. It comes from OVERBILL_AUTH_SECRET (at least 32 characters) or, on a self-hosted machine, from a
 * file created once with mode 0600. Every other key is derived from it with HKDF, one per purpose, so a leak of one purpose
 * (say the IP hashes) never reveals another. A database copy without this secret cannot verify passwords or open 2FA secrets.
 */
let master: Buffer | null = null;
function masterKey(): Buffer {
  if (master) return master;
  const env = process.env.OVERBILL_AUTH_SECRET;
  if (env) {
    if (env.length < 32) throw new Error("OVERBILL_AUTH_SECRET must be at least 32 characters.");
    master = Buffer.from(env, "utf8");
    return master;
  }
  if (process.env.NODE_ENV === "production" && process.env.OVERBILL_ALLOW_SECRET_FILE !== "1") throw new Error("Set OVERBILL_AUTH_SECRET (32+ characters) before running in production.");
  mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  const file = path.join(DATA_DIR, "auth.secret");
  if (!existsSync(file)) { writeFileSync(file, randomBytes(48).toString("base64"), { mode: 0o600 }); try { chmodSync(file, 0o600); } catch { /* ignore */ } }
  master = Buffer.from(readFileSync(file, "utf8").trim(), "utf8");
  return master;
}

const cache = new Map<string, Buffer>();
export function purposeKey(purpose: string): Buffer {
  let k = cache.get(purpose);
  if (!k) { k = Buffer.from(hkdfSync("sha256", masterKey(), Buffer.alloc(0), `overbill|${purpose}`, 32)); cache.set(purpose, k); }
  return k;
}

/** Keyed hash for tokens, recovery codes, IPs and user agents. Not reversible, and useless without the secret. */
export const keyed = (purpose: string, value: string): string => createHmac("sha256", purposeKey(purpose)).update(value).digest("base64url");

/** AES-256-GCM for small secrets at rest (the 2FA seed). Output is `iv.tag.data` in base64url. */
export function seal(plain: string, aad: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", purposeKey("seal"), iv); c.setAAD(Buffer.from(aad));
  const data = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return [iv, c.getAuthTag(), data].map((b) => b.toString("base64url")).join(".");
}
export function open(sealed: string, aad: string): string | null {
  try {
    const [iv, tag, data] = sealed.split(".").map((p) => Buffer.from(p, "base64url"));
    const d = createDecipheriv("aes-256-gcm", purposeKey("seal"), iv); d.setAAD(Buffer.from(aad)); d.setAuthTag(tag);
    return Buffer.concat([d.update(data), d.final()]).toString("utf8");
  } catch { return null; }
}
