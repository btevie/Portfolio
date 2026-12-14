import { createPublicKey, randomBytes, verify } from "node:crypto";
import { z } from "zod";
import { getDb } from "./db";
import { keyed } from "./secrets";

/**
 * Checks a Google ID token on the server. An outside identity is the pair (issuer, subject) and nothing else: the email in the
 * token is never read, so owning a matching address does not open an account. Off unless OVERBILL_OIDC_CLIENT_ID is set.
 */
export const ISSUER = "https://accounts.google.com";
const JWKS_URL = "https://www.googleapis.com/oauth2/v3/certs";
export const NONCE_MS = 120_000;
const MAX_TOKEN_AGE_S = 600, SKEW_S = 60;

export const oidcClientId = (): string | null => process.env.OVERBILL_OIDC_CLIENT_ID || null;

export type IdTokenResult =
  | { ok: true; issuer: string; subject: string }
  | { ok: false; reason: "MALFORMED" | "UNKNOWN_KEY" | "SIGNATURE" | "CLAIMS" | "NONCE" | "UNAVAILABLE" };

/** A single-use value bound to one browser or one session, which the ID token must carry. */
export function issueNonce(binding: string): string {
  const nonce = randomBytes(32).toString("base64url"), db = getDb(), now = Date.now();
  db.prepare("DELETE FROM oidc_nonces WHERE expires_at <= ? OR binding = ?").run(now, binding);
  db.prepare("INSERT INTO oidc_nonces (nonce_hash, binding, expires_at) VALUES (?, ?, ?)").run(keyed("oidc-nonce", nonce), binding, now + NONCE_MS);
  return nonce;
}
/** Deleting is the check, so a nonce cannot be used twice even by requests arriving together. */
const consumeNonce = (nonce: string, binding: string) =>
  Number(getDb().prepare("DELETE FROM oidc_nonces WHERE nonce_hash = ? AND binding = ? AND expires_at > ?").run(keyed("oidc-nonce", nonce), binding, Date.now()).changes) === 1;

const Jwks = z.object({ keys: z.array(z.object({ kid: z.string(), kty: z.literal("RSA"), n: z.string(), e: z.string() })) });
let cache: { at: number; keys: Map<string, JsonWebKey> } | null = null;
/** Google's signing keys, kept for an hour. An unknown key id refetches at most once a minute, so junk tokens cannot make us hammer Google. */
async function signingKey(kid: string): Promise<JsonWebKey | "UNKNOWN" | "UNAVAILABLE"> {
  const age = cache ? Date.now() - cache.at : Infinity;
  if (age > 3_600_000 || (!cache?.keys.has(kid) && age > 60_000)) {
    try {
      const r = await fetch(JWKS_URL, { cache: "no-store", signal: AbortSignal.timeout(5_000) });
      if (!r.ok) throw new Error(`status ${r.status}`);
      const { keys } = Jwks.parse(await r.json());
      cache = { at: Date.now(), keys: new Map(keys.map((k) => [k.kid, { kty: k.kty, n: k.n, e: k.e }])) };
    } catch (err) {
      console.error("oidc keys", err instanceof Error ? err.name : "error");
      return "UNAVAILABLE"; // fail closed: an unverifiable token is never accepted
    }
  }
  return cache?.keys.get(kid) ?? "UNKNOWN";
}

const Header = z.object({ alg: z.literal("RS256"), kid: z.string().max(200) });
const Claims = z.object({ iss: z.string(), sub: z.string().min(1).max(255), aud: z.string(), azp: z.string().optional(), exp: z.number(), iat: z.number(), nonce: z.string().max(200) });
const part = (s: string): unknown => { try { return JSON.parse(Buffer.from(s, "base64url").toString("utf8")); } catch { return null; } };

export async function verifyIdToken(token: string, binding: string): Promise<IdTokenResult> {
  const clientId = oidcClientId();
  const [h, p, sig, extra] = token.split(".");
  if (!clientId || !h || !p || !sig || extra !== undefined) return { ok: false, reason: "MALFORMED" };
  const header = Header.safeParse(part(h));
  if (!header.success) return { ok: false, reason: "MALFORMED" }; // includes "alg": "none" and HMAC downgrades
  const jwk = await signingKey(header.data.kid);
  if (jwk === "UNAVAILABLE") return { ok: false, reason: "UNAVAILABLE" };
  if (jwk === "UNKNOWN") return { ok: false, reason: "UNKNOWN_KEY" };
  if (!verify("RSA-SHA256", Buffer.from(`${h}.${p}`), createPublicKey({ key: jwk, format: "jwk" }), Buffer.from(sig, "base64url"))) return { ok: false, reason: "SIGNATURE" };
  const claims = Claims.safeParse(part(p));
  if (!claims.success) return { ok: false, reason: "CLAIMS" };
  const c = claims.data, s = Date.now() / 1000;
  const issuer = c.iss === "accounts.google.com" ? ISSUER : c.iss;
  if (issuer !== ISSUER || c.aud !== clientId || (c.azp !== undefined && c.azp !== clientId) || c.exp <= s || c.iat > s + SKEW_S || c.iat < s - MAX_TOKEN_AGE_S) return { ok: false, reason: "CLAIMS" };
  if (!consumeNonce(c.nonce, binding)) return { ok: false, reason: "NONCE" };
  return { ok: true, issuer, subject: c.sub };
}
