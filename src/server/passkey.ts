import { generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse, type AuthenticationResponseJSON, type AuthenticatorTransportFuture, type RegistrationResponseJSON } from "@simplewebauthn/server";
import { getDb } from "./db";
import { issueToken, redeem } from "./tokens";

/**
 * Passkeys (WebAuthn). The browser proves it holds a key bound to this site, after the device has checked who is using it (PIN or
 * biometric), so a passkey sign-in needs no password or code. Each challenge works once, for five minutes.
 */
const CHALLENGE_MS = 5 * 60_000;
const rp = (origin: string) => ({ rpID: new URL(origin).hostname, origin });

type Row = { id: string; user_id: string; public_key: Uint8Array; counter: number; transports: string; name: string; created_at: number };
export type PasskeyInfo = { id: string; name: string; createdAt: number };
export const listPasskeys = (userId: string): PasskeyInfo[] =>
  (getDb().prepare("SELECT id, name, created_at FROM passkeys WHERE user_id = ? ORDER BY created_at").all(userId) as Pick<Row, "id" | "name" | "created_at">[]).map((r) => ({ id: r.id, name: r.name, createdAt: r.created_at }));
/** The owner is part of the delete, so nobody can remove someone else's by naming it. */
export const removePasskey = (userId: string, id: string): boolean => Number(getDb().prepare("DELETE FROM passkeys WHERE id = ? AND user_id = ?").run(id, userId).changes) === 1;

export async function registrationOptions(origin: string, user: { id: string; email: string; name: string }) {
  const mine = getDb().prepare("SELECT id, transports FROM passkeys WHERE user_id = ?").all(user.id) as Pick<Row, "id" | "transports">[];
  const options = await generateRegistrationOptions({
    rpName: "Overbill", rpID: rp(origin).rpID, userName: user.email, userDisplayName: user.name, userID: new TextEncoder().encode(user.id),
    attestationType: "none", excludeCredentials: mine.map((c) => ({ id: c.id, transports: JSON.parse(c.transports) as AuthenticatorTransportFuture[] })),
    authenticatorSelection: { residentKey: "required", userVerification: "required" },
  });
  issueToken("webauthn-register", CHALLENGE_MS, { userId: user.id, token: options.challenge });
  return options;
}

export async function register(origin: string, userId: string, response: RegistrationResponseJSON, name: string): Promise<boolean> {
  try {
    const { rpID } = rp(origin);
    const r = await verifyRegistrationResponse({ response, expectedOrigin: origin, expectedRPID: rpID, requireUserVerification: true, expectedChallenge: (c) => redeem("webauthn-register", c)?.user_id === userId });
    if (!r.verified || !r.registrationInfo) return false;
    const c = r.registrationInfo.credential;
    return Number(getDb().prepare("INSERT OR IGNORE INTO passkeys (id, user_id, public_key, counter, transports, name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(c.id, userId, c.publicKey, c.counter, JSON.stringify(response.response.transports ?? []), name, Date.now()).changes) === 1;
  } catch { return false; }
}

export async function loginOptions(origin: string) {
  // No list of accounts or keys: the authenticator offers its own, so this reply is the same for everyone.
  const options = await generateAuthenticationOptions({ rpID: rp(origin).rpID, userVerification: "required", allowCredentials: [] });
  issueToken("webauthn-login", CHALLENGE_MS, { token: options.challenge });
  return options;
}

/** The account the passkey belongs to, or null. */
export async function verifyLogin(origin: string, response: AuthenticationResponseJSON): Promise<string | null> {
  const row = getDb().prepare("SELECT * FROM passkeys WHERE id = ?").get(response.id) as Row | undefined;
  if (!row) return null;
  try {
    const { rpID } = rp(origin);
    const r = await verifyAuthenticationResponse({
      response, expectedOrigin: origin, expectedRPID: rpID, requireUserVerification: true,
      expectedChallenge: (c) => redeem("webauthn-login", c) !== null,
      // The library refuses a signature counter that has gone backwards: a sign of a copied key.
      credential: { id: row.id, publicKey: new Uint8Array(row.public_key), counter: row.counter, transports: JSON.parse(row.transports) as AuthenticatorTransportFuture[] },
    });
    if (!r.verified) return null;
    // Only forward from the counter that was checked, so two replies from a copied key cannot both move it.
    const moved = getDb().prepare("UPDATE passkeys SET counter = ? WHERE id = ? AND counter = ?").run(r.authenticationInfo.newCounter, row.id, row.counter).changes;
    return Number(moved) === 1 ? row.user_id : null;
  } catch { return null; }
}
