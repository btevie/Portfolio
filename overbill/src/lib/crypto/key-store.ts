import { getSubtle } from "../crypto-guard";

/**
 * The only place raw key material is ever made. Keys are derived as non-extractable `CryptoKey`s and kept in a table; callers
 * hold a small integer handle, never the key. In the browser this class runs inside a dedicated Web Worker (crypto.worker.ts),
 * so the React UI thread has no reference to a key at all, and script on the page cannot call `exportKey` on something it cannot reach.
 */
export type KeySpec =
  | { kind: "pbkdf2"; secret: string; salt: Uint8Array; iterations: number }
  /** A hardware-backed secret (WebAuthn PRF output) stretched with HKDF-SHA-256. */
  | { kind: "prf"; secret: Uint8Array; salt: Uint8Array; info: string };

/** PBKDF2-SHA-256 to a non-extractable AES-256-GCM key. The passphrase bytes are zeroed as soon as they have been used. */
export async function deriveAesKey(passphrase: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const subtle = getSubtle();
  const pw = new TextEncoder().encode(passphrase);
  try {
    const base = await subtle.importKey("raw", pw, "PBKDF2", false, ["deriveKey"]);
    return await subtle.deriveKey({ name: "PBKDF2", salt: salt as BufferSource, iterations, hash: "SHA-256" }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  } finally { pw.fill(0); }
}

export class KeyStore {
  private keys = new Map<number, CryptoKey>();
  private next = 1;
  /** Bumped by `clear()`. A derivation that was still running when the session was cleared must not put a usable key back. */
  private epoch = 0;

  async derive(spec: KeySpec): Promise<number> {
    const subtle = getSubtle();
    const epoch = this.epoch;
    let key: CryptoKey;
    if (spec.kind === "pbkdf2") {
      key = await deriveAesKey(spec.secret, spec.salt, spec.iterations);
    } else {
      try {
        const base = await subtle.importKey("raw", spec.secret as BufferSource, "HKDF", false, ["deriveKey"]);
        key = await subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt: spec.salt as BufferSource, info: new TextEncoder().encode(spec.info) as BufferSource }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
      } finally { spec.secret.fill(0); }
    }
    if (epoch !== this.epoch) throw new Error("locked"); // cleared while the key was being derived: the late result is discarded
    const handle = this.next++;
    this.keys.set(handle, key);
    return handle;
  }

  has(handle: number) { return this.keys.has(handle); }

  private key(handle: number): CryptoKey {
    const k = this.keys.get(handle);
    if (!k) throw new Error("locked");
    return k;
  }

  /** A fresh 96-bit random IV every call. The plaintext bytes are zeroed as soon as the cipher has used them. */
  async encrypt(handle: number, plaintext: string, aad: Uint8Array | null): Promise<{ iv: Uint8Array<ArrayBuffer>; data: Uint8Array<ArrayBuffer> }> {
    const subtle = getSubtle();
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const plain = new TextEncoder().encode(plaintext);
    try {
      const params: AesGcmParams = aad ? { name: "AES-GCM", iv, additionalData: aad as BufferSource } : { name: "AES-GCM", iv };
      return { iv, data: new Uint8Array(await subtle.encrypt(params, this.key(handle), plain)) };
    } finally { plain.fill(0); }
  }

  async decrypt(handle: number, iv: Uint8Array, data: Uint8Array, aad: Uint8Array | null): Promise<string> {
    const subtle = getSubtle();
    const params: AesGcmParams = aad ? { name: "AES-GCM", iv: iv as BufferSource, additionalData: aad as BufferSource } : { name: "AES-GCM", iv: iv as BufferSource };
    const plain = new Uint8Array(await subtle.decrypt(params, this.key(handle), data as BufferSource));
    try { return new TextDecoder().decode(plain); } finally { plain.fill(0); }
  }

  drop(handle: number) { this.keys.delete(handle); }
  clear() { this.epoch++; this.keys.clear(); }
}
