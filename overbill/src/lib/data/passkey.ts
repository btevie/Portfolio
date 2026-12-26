import { randomBytes } from "../crypto-guard";

/**
 * WebAuthn passkey with the PRF extension: the authenticator (Touch ID, Face ID, a security key) computes a secret that never
 * leaves it except as a 32-byte output for one salt. That secret is stretched with HKDF and used as the vault key, so the
 * key is tied to the hardware and needs a user-verified gesture to recreate. Not every browser or authenticator supports PRF;
 * `passkeySupported()` says so, and the passphrase (PBKDF2) path stays available as the fallback.
 */
const b64 = (b: Uint8Array) => { let s = ""; for (const x of b) s += String.fromCharCode(x); return btoa(s); };
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export const passkeySupported = (): boolean =>
  typeof window !== "undefined" && typeof PublicKeyCredential !== "undefined" && typeof navigator !== "undefined" && !!navigator.credentials && window.isSecureContext;

type PrfResults = { prf?: { enabled?: boolean; results?: { first?: ArrayBuffer } } };

/**
 * A passkey belongs to one domain (its RP ID) for good. Set NEXT_PUBLIC_OVERBILL_RP_ID to the site's main domain, before people
 * turn the lock on, and subdomains can change without losing access. A move to a different domain always needs the backup.
 */
const within = (host: string, domain: string) => host === domain || host.endsWith(`.${domain}`);
function newRpId(): string {
  const host = window.location.hostname, pinned = process.env.NEXT_PUBLIC_OVERBILL_RP_ID;
  return pinned && within(host, pinned) ? pinned : host;
}

/** Asks the authenticator for the PRF output for `prfSalt`. Needs a user gesture and user verification. Returns a fresh 32-byte array the caller must zero. */
export async function passkeyPrf(credentialId: string, prfSalt: string, rpId?: string): Promise<Uint8Array> {
  if (rpId && !within(window.location.hostname, rpId)) throw new Error(`This passkey (PRF lock) was made for ${rpId} and only works there. Open Overbill at that address, or restore your backup here.`);
  const cred = (await navigator.credentials.get({
    publicKey: {
      challenge: randomBytes(32),
      ...(rpId ? { rpId } : {}), // locks made before this have none, and use the current host as before
      allowCredentials: [{ type: "public-key", id: unb64(credentialId) as BufferSource }],
      userVerification: "required",
      timeout: 60_000,
      extensions: { prf: { eval: { first: unb64(prfSalt) as BufferSource } } } as AuthenticationExtensionsClientInputs,
    },
  })) as PublicKeyCredential | null;
  const out = (cred?.getClientExtensionResults() as PrfResults | undefined)?.prf?.results?.first;
  if (!out || out.byteLength < 32) throw new Error("This passkey or browser cannot make a hardware key (no PRF support). Use a passphrase instead.");
  return new Uint8Array(out.slice(0, 32));
}

/** Creates a passkey for the vault and checks that it can produce a PRF secret. */
export async function createPasskey(): Promise<{ credentialId: string; prfSalt: string; rpId: string }> {
  const prfSalt = b64(randomBytes(32)), rpId = newRpId();
  const cred = (await navigator.credentials.create({
    publicKey: {
      rp: { name: "Overbill", id: rpId },
      user: { id: randomBytes(16), name: "overbill-vault", displayName: "Overbill vault" },
      challenge: randomBytes(32),
      pubKeyCredParams: [{ type: "public-key", alg: -7 }, { type: "public-key", alg: -257 }],
      authenticatorSelection: { userVerification: "required", residentKey: "preferred" },
      timeout: 60_000,
      extensions: { prf: {} } as AuthenticationExtensionsClientInputs,
    },
  })) as PublicKeyCredential | null;
  if (!cred) throw new Error("No passkey was created.");
  if ((cred.getClientExtensionResults() as PrfResults).prf?.enabled === false) throw new Error("This authenticator does not support hardware-backed keys (PRF). Use a passphrase instead.");
  const credentialId = b64(new Uint8Array(cred.rawId));
  // Some authenticators only return the secret on a later "get": prove it works now, so the vault is never sealed with an unusable key.
  (await passkeyPrf(credentialId, prfSalt, rpId)).fill(0);
  return { credentialId, prfSalt, rpId };
}
