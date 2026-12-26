import { verifyEntries, type TamperEntry } from "../tamper-log";

/**
 * A seal signs the head of the evidence chain with a key that lives only on this device (ECDSA P-256, private key not extractable).
 * Anyone given the exported public key can check that the same device sealed exactly this chain, and that it has not changed since.
 * It does not name a person, and it cannot prove the sealing time to a third party: keep the head hash somewhere outside this browser
 * (an email to yourself, a printout) to anchor the date.
 */
export interface Seal { length: number; head: string; at: string; signature: string; publicKey: JsonWebKey }

const ALGO = { name: "ECDSA", hash: "SHA-256" } as const;
const subtle = () => globalThis.crypto.subtle;
const b64 = (b: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(b)));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const message = (length: number, head: string, at: string) => new TextEncoder().encode(`overbill-seal-1|${length}|${head}|${at}`);

export const newSealKey = (): Promise<CryptoKeyPair> => subtle().generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, ["sign", "verify"]) as Promise<CryptoKeyPair>;

/** Public keys are exportable even when the private key is not. */
export async function sealChain(log: readonly TamperEntry[], key: CryptoKeyPair, at: string): Promise<Seal> {
  if (!log.length) throw new Error("There is nothing to seal yet.");
  if ((await verifyEntries(log)) !== -1) throw new Error("The chain is already broken: sealing it would hide that.");
  const head = log[log.length - 1].hash;
  const sig = await subtle().sign(ALGO, key.privateKey, message(log.length, head, at));
  return { length: log.length, head, at, signature: b64(sig), publicKey: await subtle().exportKey("jwk", key.publicKey) };
}

export type SealResult = "valid" | "chain-changed" | "bad-signature";

/** Checks the seal against a chain: the first `seal.length` entries must still end in the sealed head, and the signature must verify. Later entries are fine. */
export async function checkSeal(seal: Seal, log: readonly TamperEntry[]): Promise<SealResult> {
  try {
    const at = log[seal.length - 1];
    if (!at || at.hash !== seal.head || (await verifyEntries(log.slice(0, seal.length))) !== -1) return "chain-changed";
    const key = await subtle().importKey("jwk", seal.publicKey, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    return (await subtle().verify(ALGO, key, unb64(seal.signature), message(seal.length, seal.head, seal.at))) ? "valid" : "bad-signature";
  } catch { return "bad-signature"; }
}

/** Short fingerprint of the public key, to show next to a seal and to compare with a copy kept elsewhere. */
export async function keyFingerprint(jwk: JsonWebKey): Promise<string> {
  const d = await subtle().digest("SHA-256", new TextEncoder().encode(`${jwk.crv}|${jwk.x}|${jwk.y}`));
  return [...new Uint8Array(d)].slice(0, 8).map((b) => b.toString(16).padStart(2, "0")).join("");
}
