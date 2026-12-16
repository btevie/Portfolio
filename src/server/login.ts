import { NextRequest } from "next/server";
import { audit } from "./audit";
import { createPendingSession, knownDevice, normaliseEmail, openSession, type Authenticated } from "./auth";
import { botCheckOn, humanVerified } from "./bot";
import { breachCheck } from "./breach";
import { getDb } from "./db";
import { clientIp } from "./http";
import { blocked, clearRate, failures, hit, refund, strike } from "./limits";
import { Busy, checkPassword, dummyHash, hashPassword } from "./password";
import { keyed } from "./secrets";

export type UserRow = { id: string; email: string; name: string; pw_hash: string; totp_secret: string | null; totp_pending: string | null; totp_enabled: number; totp_last_step: number; session_version: number };
export const userByEmail = (email: string) => getDb().prepare("SELECT * FROM users WHERE email = ?").get(email) as UserRow | undefined;
export const userById = (id: string) => getDb().prepare("SELECT * FROM users WHERE id = ?").get(id) as UserRow | undefined;

type Cookie = { token: string; maxAge: number };
/** Every way a sign-in can end. The route switches over `kind`, so a new or forgotten branch does not compile. */
export type LoginOutcome =
  | Authenticated
  | ({ kind: "MFA_REQUIRED"; challengeId: string; expiresAt: Date } & Cookie)
  | ({ kind: "PASSWORD_COMPROMISED_RESET_REQUIRED"; userId: string } & Cookie)
  // No "LOCKED": a separate answer for a locked account would say that the account exists.
  | { kind: "DENIED"; code: "INVALID_CREDENTIALS" | "RATE_LIMITED" | "BOT_CHECK_REQUIRED" };

export const mfaRequired = (req: NextRequest, userId: string, breached: boolean): LoginOutcome => {
  const s = createPendingSession(req, userId, breached ? "mfa-reset" : "mfa");
  return { kind: "MFA_REQUIRED", challengeId: s.idHash, expiresAt: s.expiresAt, token: s.token, maxAge: s.maxAge };
};
export const resetRequired = (req: NextRequest, userId: string): LoginOutcome => {
  const s = createPendingSession(req, userId, "reset");
  return { kind: "PASSWORD_COMPROMISED_RESET_REQUIRED", userId, token: s.token, maxAge: s.maxAge };
};

const WINDOW = 15 * 60_000;
type Limit = [key: string, max: number, windowMs: number];

/** The password step: limits, bot check, verification, the leaked-password check, then whatever the account still owes. */
export async function passwordLogin(req: NextRequest, rawEmail: string, pw: string, challenge?: string): Promise<LoginOutcome> {
  const email = normaliseEmail(rawEmail), id = keyed("identifier", email), address = clientIp(req), addressed = address !== "direct", ip = keyed("ip", address);
  const u = userByEmail(email);
  const device = u ? knownDevice(req, u) : null;
  // A browser that has signed in before has its own allowance. Everyone else is limited by account and by address; with no
  // address to go on, the address limit becomes one generous ceiling for the whole server.
  const limits: Limit[] = device ? [[`fail:dev:${device}`, 5, WINDOW]]
    : [[`fail:acct:${id}`, 5, WINDOW], addressed ? [`fail:ip:${ip}`, 20, WINDOW] : ["fail:anon", 300, WINDOW]];
  // Anyone can cause these rows without an account, so how many are written is capped, per address and overall.
  const note = (event: "login_throttled" | "bot_check_failed", reason?: string) => {
    if (hit(`audit:login:${ip}`, addressed ? 20 : 200, 3_600_000) && hit("audit:login", 2_000, 3_600_000)) audit(event, req, undefined, { email, reason });
  };
  const throttled = (reason: string): LoginOutcome => { note("login_throttled", reason); return { kind: "DENIED", code: "RATE_LIMITED" }; };
  // Limits shared by all strangers can be used up by a flood. With the bot check on, a person who passes it is counted in a
  // separate allowance instead of being turned away. The account's own limit, and the address's, still apply.
  const shared = (k: string) => k === "fail:anon";
  const crowded = () => !device && (blocked("global:login", 600) || (!addressed && blocked("fail:anon", 300)));
  if (limits.some(([k, max]) => !shared(k) && blocked(k, max))) return throttled("failures");
  if (crowded() && !botCheckOn()) return throttled("global");
  // After a failure on this account, or in a flood, a person has to be on the other end. Counted for unknown addresses too.
  let human = false;
  if (!device && botCheckOn() && (crowded() || failures(`fail:acct:${id}`) > 0)) {
    if (!(await humanVerified(req, challenge))) {
      note("bot_check_failed");
      return { kind: "DENIED", code: "BOT_CHECK_REQUIRED" };
    }
    human = true;
  }
  const lane = crowded() ? ":human" : "";
  if (lane && !human) return botCheckOn() ? { kind: "DENIED", code: "BOT_CHECK_REQUIRED" } : throttled("global");
  for (const l of limits) if (shared(l[0])) l[0] += lane;
  // Checked again and counted with nothing awaited between, so a burst of parallel guesses cannot all slip under the limit.
  if (limits.some(([k, max]) => blocked(k, max))) return throttled("failures");
  // The server-wide ceiling counts only requests about to cost a password check, and never a browser that has signed in before:
  // otherwise one client's refused requests would shut everybody out.
  if (!device && !hit(`global:login${lane}`, lane ? 300 : 600, 60_000)) return throttled("global");
  for (const [k, max, windowMs] of limits) hit(k, max, windowMs);
  let match: Awaited<ReturnType<typeof checkPassword>>;
  try {
    match = await checkPassword(pw, u?.pw_hash ?? (await dummyHash())); // always runs, found or not
  } catch (err) {
    if (err instanceof Busy) for (const [k] of limits) refund(k); // no password was checked, so this was not a guess
    throw err;
  }
  if (!u || !match) {
    for (const [k, max, windowMs] of limits) strike(k, max, windowMs);
    audit("login_failed", req, u?.id, { email });
    return { kind: "DENIED", code: "INVALID_CREDENTIALS" };
  }
  clearRate(limits[0][0]);
  for (const [k] of limits.slice(1)) refund(k);
  // Only after the password is proven, so it adds nothing to the timing of a failure.
  const breached = (await breachCheck(pw)) === "breached";
  if (breached) audit("login_breached_password", req, u.id);
  // The checks above take a while. Read the account again: a password changed or sessions revoked meanwhile must not still sign
  // this one in, and two-factor turned on meanwhile must be asked for. Nothing is awaited between this and the session being made.
  // Secret rotation: a hash made under the retiring secret is made again, only over the one that was just checked.
  let seenHash = u.pw_hash;
  if (match === "previous") {
    const fresh = await hashPassword(pw);
    if (Number(getDb().prepare("UPDATE users SET pw_hash = ? WHERE id = ? AND pw_hash = ?").run(fresh, u.id, u.pw_hash).changes) === 1) seenHash = fresh;
  }
  const current = userById(u.id);
  if (!current || current.pw_hash !== seenHash || current.session_version !== u.session_version) { audit("login_failed", req, u.id, { email, reason: "changed_meanwhile" }); return { kind: "DENIED", code: "INVALID_CREDENTIALS" }; }
  if (current.totp_enabled) { audit("login_password_ok", req, u.id); return mfaRequired(req, u.id, breached); }
  if (breached) return resetRequired(req, u.id);
  audit("login", req, u.id);
  return openSession(req, u.id);
}
