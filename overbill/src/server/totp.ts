import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/** RFC 6238 time-based codes: HMAC-SHA1, 6 digits, 30-second steps. */
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
export function base32(buf: Buffer): string {
  let bits = 0, value = 0, out = "";
  for (const b of buf) { value = (value << 8) | b; bits += 8; while (bits >= 5) { out += ALPHABET[(value >>> (bits - 5)) & 31]; bits -= 5; } }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}
export function unbase32(s: string): Buffer {
  let bits = 0, value = 0; const out: number[] = [];
  for (const ch of s.replace(/=+$/, "").toUpperCase()) { const i = ALPHABET.indexOf(ch); if (i < 0) continue; value = (value << 5) | i; bits += 5; if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; } }
  return Buffer.from(out);
}
export const newSecret = (): string => base32(randomBytes(20)); // 160 bits

export function codeAt(secret: string, step: number): string {
  const msg = Buffer.alloc(8); msg.writeBigUInt64BE(BigInt(step));
  const h = createHmac("sha1", unbase32(secret)).update(msg).digest();
  const o = h[h.length - 1] & 15;
  const n = ((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(n % 1_000_000).padStart(6, "0");
}

/** Returns the matching time step (so the caller can refuse a replay), or null. Accepts one step either side for clock drift. */
export function verifyTotp(secret: string, code: string, lastStep: number, now = Date.now()): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  const cur = Math.floor(now / 30_000);
  let hit: number | null = null;
  for (const s of [cur - 1, cur, cur + 1]) {
    const a = Buffer.from(codeAt(secret, s)), b = Buffer.from(code);
    if (timingSafeEqual(a, b) && s > lastStep) hit = s; // every candidate is compared: no early exit
  }
  return hit;
}

export const otpauthUri = (secret: string, email: string) => `otpauth://totp/Overbill:${encodeURIComponent(email)}?secret=${secret}&issuer=Overbill&algorithm=SHA1&digits=6&period=30`;

/** Ten single-use recovery codes, formatted xxxxx-xxxxx. */
export const newRecoveryCodes = (): string[] => Array.from({ length: 10 }, () => { const s = base32(randomBytes(7)).slice(0, 10).toLowerCase(); return `${s.slice(0, 5)}-${s.slice(5)}`; });
