import { randomBytes } from "node:crypto";
import { getDb } from "./db";
import { keyed } from "./secrets";

/** Single-use tokens: emailed links and passkey challenges. Only the keyed hash is stored. */
export type Purpose = "confirm" | "reset" | "webauthn-register" | "webauthn-login";
export type TokenRow = { user_id: string | null; payload: string | null };

export function issueToken(purpose: Purpose, lifeMs: number, more: { userId?: string; payload?: string; token?: string } = {}): string {
  const token = more.token ?? randomBytes(32).toString("base64url");
  getDb().prepare("INSERT INTO auth_tokens (token_hash, purpose, user_id, payload, expires_at) VALUES (?, ?, ?, ?, ?)")
    .run(keyed(purpose, token), purpose, more.userId ?? null, more.payload ?? null, Date.now() + lifeMs);
  return token;
}
/** A look without spending it, for checks that come before the decision. Never act on this alone: spend it with `redeem`. */
export const peekToken = (purpose: Purpose, token: string): TokenRow | null =>
  (getDb().prepare("SELECT user_id, payload FROM auth_tokens WHERE token_hash = ? AND purpose = ? AND used_at IS NULL AND expires_at > ?").get(keyed(purpose, token), purpose, Date.now()) as TokenRow | undefined) ?? null;
/** Spends the token. One statement decides it, so of any number of simultaneous attempts exactly one gets the row. */
export const redeem = (purpose: Purpose, token: string): TokenRow | null =>
  (getDb().prepare("UPDATE auth_tokens SET used_at = ? WHERE token_hash = ? AND purpose = ? AND used_at IS NULL AND expires_at > ? RETURNING user_id, payload")
    .get(Date.now(), keyed(purpose, token), purpose, Date.now()) as TokenRow | undefined) ?? null;
export const dropTokens = (purpose: Purpose, userId: string) => { getDb().prepare("DELETE FROM auth_tokens WHERE purpose = ? AND user_id = ?").run(purpose, userId); };
export const sweepTokens = () => { getDb().prepare("DELETE FROM auth_tokens WHERE expires_at <= ?").run(Date.now()); };
