/**
 * DOM clobbering guard. A page that lets markup carry `id`/`name` attributes can have `window.crypto` (or `crypto.subtle`)
 * replaced by an element, so a "hash" or "encrypt" call would run attacker code. Every cryptographic call in Overbill gets its
 * SubtleCrypto through here, which refuses anything that is not the browser's own object.
 */
const tag = (v: unknown) => Object.prototype.toString.call(v);

/** The browser has no WebCrypto here (typically a plain http:// address that is not localhost). Not an attack, so the message says how to fix it. */
export class CryptoUnavailable extends Error {
  constructor() { super("Encryption needs a secure connection. Open Overbill over https:// or on localhost."); this.name = "CryptoUnavailable"; }
}

export class CryptoClobbered extends Error {
  constructor() { super("The browser's crypto object has been tampered with, so encryption was refused."); this.name = "CryptoClobbered"; }
}

/** Returns the real SubtleCrypto, or throws CryptoClobbered. */
export function getSubtle(root: { crypto?: unknown } = globalThis): SubtleCrypto {
  const c = root.crypto as { subtle?: unknown; getRandomValues?: unknown } | undefined;
  const node = typeof Node !== "undefined" ? Node : undefined;
  // crypto exists but has no subtle: an insecure context, not tampering.
  if (c && typeof c === "object" && tag(c) === "[object Crypto]" && c.subtle === undefined) throw new CryptoUnavailable();
  if (!c || typeof c !== "object" || (node && c instanceof node) || tag(c) !== "[object Crypto]") throw new CryptoClobbered();
  const s = c.subtle as Record<string, unknown> | undefined;
  if (!s || typeof s !== "object" || (node && s instanceof node) || tag(s) !== "[object SubtleCrypto]") throw new CryptoClobbered();
  for (const m of ["encrypt", "decrypt", "deriveKey", "deriveBits", "importKey", "digest"]) if (typeof s[m] !== "function") throw new CryptoClobbered();
  if (typeof c.getRandomValues !== "function") throw new CryptoClobbered();
  return s as unknown as SubtleCrypto;
}

/** Random bytes from the browser's CSPRNG, after the same check. */
export function randomBytes(n: number): Uint8Array<ArrayBuffer> {
  getSubtle();
  return crypto.getRandomValues(new Uint8Array(n));
}
