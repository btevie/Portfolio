import { NextRequest } from "next/server";
import { audit, blocked, clearRate, createPendingSession, hit, knownDevice, normaliseEmail, openSession, refund, type Authenticated } from "./auth";
import { isBreached } from "./breach";
import { getDb } from "./db";
import { clientIp, ipHash } from "./http";
import { dummyHash, verifyPassword } from "./password";
import { clearAttempts, reserveAttempt } from "./throttle";

export type UserRow = { id: string; email: string; name: string; pw_hash: string; totp_secret: string | null; totp_pending: string | null; totp_enabled: number; totp_last_step: number };
export const userByEmail = (email: string) => getDb().prepare("SELECT * FROM users WHERE email = ?").get(email) as UserRow | undefined;
export const userById = (id: string) => getDb().prepare("SELECT * FROM users WHERE id = ?").get(id) as UserRow | undefined;

type Cookie = { token: string; maxAge: number };
/** Every way a sign-in can end. The route switches over `kind`, so a new or forgotten branch does not compile. */
export type LoginOutcome =
  | Authenticated
  | ({ kind: "MFA_REQUIRED"; challengeId: string; expiresAt: Date } & Cookie)
  | ({ kind: "PASSWORD_COMPROMISED_RESET_REQUIRED"; userId: string } & Cookie)
  // No "LOCKED": a separate answer for a locked account would say that the account exists.
  | { kind: "DENIED"; code: "INVALID_CREDENTIALS" | "RATE_LIMITED" };

export const mfaRequired = (req: NextRequest, userId: string, breached: boolean): LoginOutcome => {
  const s = createPendingSession(req, userId, breached ? "mfa-reset" : "mfa");
  return { kind: "MFA_REQUIRED", challengeId: s.idHash, expiresAt: s.expiresAt, token: s.token, maxAge: s.maxAge };
};
export const resetRequired = (req: NextRequest, userId: string): LoginOutcome => {
  const s = createPendingSession(req, userId, "reset");
  return { kind: "PASSWORD_COMPROMISED_RESET_REQUIRED", userId, token: s.token, maxAge: s.maxAge };
};

const WINDOW = 15 * 60_000;

/** The password step: limits, verification, the leaked-password check, then whatever the account still owes. */
export async function passwordLogin(req: NextRequest, email: string, pw: string): Promise<LoginOutcome> {
  const e = normaliseEmail(email), ip = ipHash(req), addressed = clientIp(req) !== "direct";
  const u = userByEmail(e);
  const device = u ? knownDevice(req, u) : null;
  // A browser that has signed in before has its own allowance. Everyone else is limited per address-and-account and per address
  // (with no address to go on, one generous ceiling for the whole server), and slowed down per account (see throttle.ts).
  const limits: [key: string, max: number, windowMs: number][] = device ? [[`fail:dev:${device}`, 5, WINDOW]]
    : addressed ? [[`fail:pair:${e}:${ip}`, 5, WINDOW], [`fail:ip:${ip}`, 40, WINDOW]] : [["fail:anon", 300, WINDOW]];
  const account = device ? null : `acct:${e}`;
  // Checked before any password work.
  if (limits.some(([k, max]) => blocked(k, max)) || (!device && addressed && !hit(`login:ip:${ip}`, 60, WINDOW)) || (account && reserveAttempt(account).kind === "WAIT")) { audit("login_throttled", req); return { kind: "DENIED", code: "RATE_LIMITED" }; }
  // Counted now, with nothing awaited since the check, so a burst of parallel guesses cannot all slip under the limit.
  for (const [k, max, windowMs] of limits) hit(k, max, windowMs);
  const ok = await verifyPassword(pw, u?.pw_hash ?? (await dummyHash())); // always runs, found or not
  if (!u || !ok) { audit("login_failed", req, u?.id); return { kind: "DENIED", code: "INVALID_CREDENTIALS" }; }
  if (account) clearAttempts(account);
  // The person's own counters start over; a shared per-address ceiling only gets this one attempt back.
  for (const [k] of limits) if (k.startsWith("fail:dev:") || k.startsWith("fail:pair:")) clearRate(k); else refund(k);
  // Only after the password is proven, so it adds nothing to the timing of a failure.
  const breached = await isBreached(pw);
  if (breached) audit("login_breached_password", req, u.id);
  // The checks above take a while. Read the account again: a password changed meanwhile must not still sign this one in, and
  // two-factor turned on meanwhile must be asked for. Nothing is awaited between this and the session being made.
  const current = userById(u.id);
  if (!current || current.pw_hash !== u.pw_hash) { audit("login_failed", req, u.id); return { kind: "DENIED", code: "INVALID_CREDENTIALS" }; }
  if (current.totp_enabled) { audit("login_password_ok", req, u.id); return mfaRequired(req, u.id, breached); }
  if (breached) return resetRequired(req, u.id);
  audit("login", req, u.id);
  return openSession(req, u.id);
}
