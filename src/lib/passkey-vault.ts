/**
 * `.overbill` bundle sealed with a passkey (WebAuthn PRF extension → HKDF → AES-256-GCM). It can only be opened where the
 * same passkey is available, so the passphrase backup remains the portable fallback.
 */
const MARK = "overbill-passkey-bundle";
const b64 = (b: Uint8Array) => { let s = ""; for (const x of b) s += String.fromCharCode(x); return btoa(s); };
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const random = (n: number) => crypto.getRandomValues(new Uint8Array(n));
const UNSUPPORTED = "This browser or passkey can't derive an encryption key. Use the passphrase backup instead.";

export const passkeySupported = () => typeof window !== "undefined" && !!window.PublicKeyCredential;

async function prf(credentialId: Uint8Array, salt: Uint8Array): Promise<ArrayBuffer> {
  const got = (await navigator.credentials.get({ publicKey: {
    challenge: random(32), userVerification: "required", allowCredentials: [{ type: "public-key", id: credentialId as BufferSource }],
    extensions: { prf: { eval: { first: salt } } } as AuthenticationExtensionsClientInputs,
  } })) as PublicKeyCredential | null;
  const out = (got?.getClientExtensionResults() as { prf?: { results?: { first?: ArrayBuffer } } } | undefined)?.prf?.results?.first;
  if (!out) throw new Error(UNSUPPORTED);
  return out;
}

export async function keyFromSecret(secret: ArrayBuffer, salt: Uint8Array) {
  const base = await crypto.subtle.importKey("raw", secret, "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt: salt as BufferSource, info: new TextEncoder().encode(MARK) }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

export async function sealWithPasskey(plain: string): Promise<string> {
  const made = (await navigator.credentials.create({ publicKey: {
    challenge: random(32), rp: { name: "Overbill" }, user: { id: random(16), name: "Overbill backup", displayName: "Overbill backup" },
    pubKeyCredParams: [{ type: "public-key", alg: -7 }, { type: "public-key", alg: -257 }],
    authenticatorSelection: { residentKey: "preferred", userVerification: "required" },
    extensions: { prf: {} } as AuthenticationExtensionsClientInputs,
  } })) as PublicKeyCredential | null;
  if (!made || !(made.getClientExtensionResults() as { prf?: { enabled?: boolean } }).prf?.enabled) throw new Error(UNSUPPORTED);
  const id = new Uint8Array(made.rawId), salt = random(32), iv = random(12);
  const key = await keyFromSecret(await prf(id, salt), salt);
  const data = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(plain)));
  return JSON.stringify({ format: MARK, version: 1, credentialId: b64(id), salt: b64(salt), iv: b64(iv), data: b64(data) });
}

export async function openWithPasskey(raw: string): Promise<string> {
  let x: { format?: string; credentialId: string; salt: string; iv: string; data: string };
  try { x = JSON.parse(raw); } catch { throw new Error("That isn't an Overbill passkey bundle."); }
  if (x.format !== MARK) throw new Error("That isn't an Overbill passkey bundle.");
  const salt = unb64(x.salt);
  const key = await keyFromSecret(await prf(unb64(x.credentialId), salt), salt);
  return new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(x.iv) as BufferSource }, key, unb64(x.data) as BufferSource));
}
