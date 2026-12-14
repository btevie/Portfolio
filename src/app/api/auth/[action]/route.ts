import { randomBytes } from "node:crypto";
import { NextRequest } from "next/server";
import { z } from "zod";
import { emailChange, emailConfirm, oidcLink, oidcLogin, oidcNonce, oidcUnlink, reauth, stepUpRefusal } from "@/server/account";
import { getDb, transaction } from "@/server/db";
import { audit, blocked, clearRate, clearSessionCookie, destroyAllSessions, destroySession, hashRecovery, hit, newId, noteMfaFailure, normaliseEmail, openSession, readSession, refund, setSessionCookie, validEmail } from "@/server/auth";
import { BREACHED, isBreached } from "@/server/breach";
import { clientIp, fail, guardedBody, ipHash, isResponse, json, str } from "@/server/http";
import { passwordLogin, resetRequired, userByEmail, userById, type UserRow } from "@/server/login";
import { confirmLink, mailConfigured, sendMail } from "@/server/mail";
import { dummyHash, hashPassword, passwordProblem, passwordTooLong, TOO_LONG, verifyPassword } from "@/server/password";
import { notify } from "@/server/notify";
import { BAD_LOGIN, noteNewDevice, publicUser, reply } from "@/server/reply";
import { spendSecondFactor } from "@/server/second-factor";
import { requireRecentAuth, rotateSession } from "@/server/step-up";
import { keyed, open, seal } from "@/server/secrets";
import { newRecoveryCodes, newSecret, otpauthUri, verifyTotp } from "@/server/totp";

/**
 * Login server. Every route below answers with the same shape and the same wording whether or not an account exists, takes a
 * similar time either way (a real Argon2id check is always run), and is rate limited per address, per account and per pair.
 * Open sign-up confirms the address by email first, so its reply does not say whether the address already has an account.
 * Server login is on only when OVERBILL_SERVER_AUTH=1; otherwise the app keeps its browser-only profile.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ENABLED = () => process.env.OVERBILL_SERVER_AUTH === "1";
const WINDOW = 15 * 60_000;
const LINK_MS = 3_600_000;

/** Request shapes. A field that is missing, not text or too long parses as undefined, and each route words its own refusal. */
const text = (max: number) => z.string().max(max).optional().catch(undefined);
// Long enough to reach the length check, which refuses with its own message. The whole body is capped at 8 KB.
const password = text(8_192);
const Signup = z.object({ email: text(254), name: text(100), password });
const Login = z.object({ email: text(254), password });
const Confirm = z.object({ token: text(64), password });
const Code = z.object({ code: text(40) });
const Current = z.object({ password });
const Change = z.object({ current: password, next: password });
/** Without a trusted proxy every visitor looks the same, so per-address limits would be shared by everyone. */
const hasAddress = (req: NextRequest) => clientIp(req) !== "direct";

const signedIn = (req: NextRequest, u: UserRow) => reply(openSession(req, u.id));

async function signup(req: NextRequest) {
  const b = await guardedBody(req); if (isResponse(b)) return b;
  const db = getDb();
  const count = (db.prepare("SELECT COUNT(*) AS c FROM users").get() as { c: number }).c;
  const others = process.env.OVERBILL_ALLOW_SIGNUP === "1" && mailConfigured();
  // A private installation: the first person to sign up owns it. Others need the owner to open sign-up (OVERBILL_ALLOW_SIGNUP=1).
  if (count > 0 && !others) return fail(403, "Sign-up is closed on this server.");
  if (!hit(`signup:ip:${ipHash(req)}`, hasAddress(req) ? 5 : 30, 3_600_000)) return fail(429, "Too many attempts. Try again later.");
  const f = Signup.parse(b), email = f.email, name = f.name?.trim(), pw = f.password;
  if (!email || !name || !pw) return fail(400, "Enter your name, email and a password.");
  const e = normaliseEmail(email);
  if (!validEmail(e)) return fail(400, "Enter a valid email address.");
  const problem = passwordProblem(pw, e, name);
  if (problem) return fail(400, problem);
  if (await isBreached(pw)) return fail(400, BREACHED);
  const hash = await hashPassword(pw); // done even for a taken address, so timing says nothing
  const id = newId();
  // The owner's account is made at once. "Is there no account yet?" is part of the insert, so two requests cannot both be first.
  const first = Number(db.prepare("INSERT INTO users (id, email, name, pw_hash, created_at) SELECT ?, ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM users)").run(id, e, name, hash, Date.now()).changes) === 1;
  if (first) { audit("signup", req, id); return signedIn(req, userById(id)!); }
  if (!others) return fail(403, "Sign-up is closed on this server.");
  // Everyone else confirms by email. Taken or not, the reply is the same; only the owner of the inbox learns which.
  if (hit(`signup:mail:${e}`, 3, 3_600_000)) {
    if (userByEmail(e)) {
      audit("signup_duplicate", req);
      void sendMail(e, "Your Overbill account", "Someone asked to sign up with this address, which already has an Overbill account. If it was you, log in as usual. If not, you can ignore this.");
    } else {
      const token = randomBytes(32).toString("base64url"), now = Date.now();
      db.prepare("DELETE FROM pending_signups WHERE expires_at <= ?").run(now);
      db.prepare("INSERT INTO pending_signups (token_hash, email, name, pw_hash, expires_at) VALUES (?, ?, ?, ?, ?)").run(keyed("confirm", token), e, name, hash, now + LINK_MS);
      audit("signup_pending", req);
      void sendMail(e, "Confirm your Overbill account", `Open this link within an hour and enter the password you chose:\n\n${confirmLink(token)}\n\nIf you did not sign up, ignore this. No account is made without that password.`);
    }
  }
  return json({ ok: true, stage: "verify" });
}

/** The emailed link alone is not enough: the password chosen at sign-up is asked for, so nobody can plant an account on someone else. */
async function confirm(req: NextRequest) {
  const b = await guardedBody(req); if (isResponse(b)) return b;
  const bad = "That link or password is not right, or the link has expired.";
  const { token, password: pw } = Confirm.parse(b);
  if (!token || !pw) return fail(400, bad);
  if (passwordTooLong(pw)) return fail(400, TOO_LONG);
  const th = keyed("confirm", token);
  if (!hit(`confirm:ip:${ipHash(req)}`, hasAddress(req) ? 20 : 200, WINDOW) || !hit(`confirm:${th}`, 5, WINDOW)) return fail(429, "Too many attempts. Try again in a few minutes.");
  const db = getDb();
  const p = db.prepare("SELECT email, name, pw_hash FROM pending_signups WHERE token_hash = ? AND expires_at > ?").get(th, Date.now()) as { email: string; name: string; pw_hash: string } | undefined;
  const ok = await verifyPassword(pw, p?.pw_hash ?? (await dummyHash()));
  if (!p || !ok) return fail(401, bad);
  const id = newId();
  const added = Number(db.prepare("INSERT OR IGNORE INTO users (id, email, name, pw_hash, created_at) VALUES (?, ?, ?, ?, ?)").run(id, p.email, p.name, p.pw_hash, Date.now()).changes) === 1;
  db.prepare("DELETE FROM pending_signups WHERE email = ?").run(p.email);
  if (!added) return fail(401, bad);
  audit("signup", req, id);
  return signedIn(req, userById(id)!);
}

async function login(req: NextRequest) {
  const b = await guardedBody(req); if (isResponse(b)) return b;
  const { email, password: pw } = Login.parse(b);
  if (!email || !pw) return fail(401, BAD_LOGIN);
  if (passwordTooLong(pw)) return fail(400, TOO_LONG);
  const outcome = await passwordLogin(req, email, pw);
  if (outcome.kind === "AUTHENTICATED") noteNewDevice(req, userById(outcome.userId)!);
  return reply(outcome);
}

async function loginTotp(req: NextRequest) {
  const b = await guardedBody(req); if (isResponse(b)) return b;
  const sess = readSession(req);
  if (!sess || (sess.stage !== "mfa" && sess.stage !== "mfa-reset")) return fail(401, "Sign in again.");
  const code = Code.parse(b).code?.trim();
  if (!code) return fail(400, "Enter the code.");
  const u = userById(sess.user.id)!;
  // Across sessions too: signing in again must not buy five more guesses without end.
  if (blocked(`mfa:acct:${u.id}`, 20)) return fail(429, "Too many attempts. Try again later.");
  const sixDigit = /^\d{6}$/.test(code), kMfa = `fail:mfa:${u.id}`;
  // Five tries per pending session is not enough alone: signing in again starts a new one. This cap follows the account.
  // Recovery codes are too long to guess, so they stay usable while it is closed.
  if (sixDigit && blocked(kMfa, 10)) { audit("mfa_throttled", req, u.id); return fail(429, "Too many wrong codes. Try again in an hour, or use a recovery code."); }
  const factor = spendSecondFactor(u, code);
  if (factor.kind === "WRONG") {
    if (sixDigit) hit(kMfa, 10, 3_600_000);
    hit(`mfa:acct:${u.id}`, 20, 3_600_000);
    audit("mfa_failed", req, u.id);
    return noteMfaFailure(sess.idHash) ? fail(401, "That code is not right.") : clearSessionCookie(fail(401, "Too many wrong codes. Sign in again."));
  }
  if (factor.kind === "RECOVERY_CODE") { audit("recovery_code_used", req, u.id); notify(u.email, "recovery"); }
  clearRate(kMfa);
  // Either way the half-signed-in session is destroyed and replaced.
  if (sess.stage === "mfa-reset") return reply(resetRequired(req, u.id));
  noteNewDevice(req, u);
  audit("login", req, u.id);
  return signedIn(req, u);
}

async function logout(req: NextRequest) {
  const b = await guardedBody(req); if (isResponse(b)) return b;
  const sess = readSession(req);
  if (sess) { destroySession(sess.idHash); audit("logout", req, sess.user.id); }
  // "cache" only. "storage" would erase the invoices, which live in this browser and nowhere else; cookies are cleared by name.
  return clearSessionCookie(json({ ok: true }, 200, { "Clear-Site-Data": '"cache"' }));
}

async function session(req: NextRequest) {
  const sess = readSession(req);
  return json({ ok: true, enabled: true, stage: sess?.stage === "mfa-reset" ? "mfa" : sess?.stage ?? "none", ...(sess?.stage === "full" ? { user: publicUser(sess.user) } : {}) });
}

async function totpSetup(req: NextRequest) {
  const b = await guardedBody(req); if (isResponse(b)) return b;
  const first = requireRecentAuth(req); if (first.kind !== "OK") return stepUpRefusal(first);
  const { user } = first.session;
  // A borrowed session must not be able to swap in its own authenticator: turning it off (which needs the password) comes first.
  if (user.totpEnabled) return fail(409, "Two-factor sign-in is already on. Turn it off first.");
  // Fresh proof of the password, so a borrowed session cannot add an authenticator and lock the owner out.
  if (!hit(`sensitive:${user.id}`, 5, WINDOW)) return fail(429, "Too many attempts. Try again in a few minutes.");
  const { password: pw } = Current.parse(b);
  if (pw && passwordTooLong(pw)) return fail(400, TOO_LONG);
  if (!pw || !(await verifyPassword(pw, userById(user.id)!.pw_hash))) { audit("totp_setup_denied", req, user.id); return fail(401, "Password is incorrect."); }
  const step = requireRecentAuth(req); if (step.kind !== "OK") return stepUpRefusal(step);
  refund(`sensitive:${user.id}`);
  const secret = newSecret();
  getDb().prepare("UPDATE users SET totp_pending = ? WHERE id = ? AND totp_enabled = 0").run(seal(secret, `totp|${user.id}`), user.id);
  return json({ ok: true, secret, uri: otpauthUri(secret, user.email) });
}

async function totpEnable(req: NextRequest) {
  const b = await guardedBody(req); if (isResponse(b)) return b;
  const step = requireRecentAuth(req); if (step.kind !== "OK") return stepUpRefusal(step);
  const { user, idHash } = step.session;
  if (!hit(`totp-enable:${user.id}`, 10, WINDOW)) return fail(429, "Too many attempts. Try again in a few minutes.");
  if (user.totpEnabled) return fail(409, "Two-factor sign-in is already on. Turn it off first.");
  const u = userById(user.id)!, code = Code.parse(b).code?.trim() ?? "";
  const secret = u.totp_pending ? open(u.totp_pending, `totp|${u.id}`) : null;
  const at = secret ? verifyTotp(secret, code, 0) : null;
  if (!secret || at === null) return fail(400, "That code is not right. Check the time on your phone and try again.");
  const codes = newRecoveryCodes();
  // All or nothing: two-factor is never left on without its recovery codes.
  const s = transaction((db) => {
    db.prepare("UPDATE users SET totp_secret = ?, totp_pending = NULL, totp_enabled = 1, totp_last_step = ? WHERE id = ?").run(seal(secret, `totp|${u.id}`), at, u.id);
    db.prepare("DELETE FROM recovery_codes WHERE user_id = ?").run(u.id);
    for (const c of codes) db.prepare("INSERT INTO recovery_codes (user_id, code_hash) VALUES (?, ?)").run(u.id, hashRecovery(c));
    destroyAllSessions(u.id, idHash); // devices that signed in without the second factor are signed out
    return rotateSession(idHash, false);
  });
  if (!s) return fail(401, "Sign in again.");
  notify(u.email, "totpOn");
  audit("totp_enabled", req, u.id);
  return setSessionCookie(json({ ok: true, recoveryCodes: codes }), s.token, s.maxAge); // shown once; only their hashes are kept
}

async function totpDisable(req: NextRequest) {
  const b = await guardedBody(req); if (isResponse(b)) return b;
  const first = requireRecentAuth(req); if (first.kind !== "OK") return stepUpRefusal(first);
  const { user } = first.session;
  if (!hit(`sensitive:${user.id}`, 5, WINDOW)) return fail(429, "Too many attempts. Try again in a few minutes.");
  const u = userById(user.id)!, pw = Current.parse(b).password;
  if (pw && passwordTooLong(pw)) return fail(400, TOO_LONG);
  if (!pw || !(await verifyPassword(pw, u.pw_hash))) { audit("totp_disable_denied", req, u.id); return fail(401, "Password is incorrect."); }
  const step = requireRecentAuth(req); if (step.kind !== "OK") return stepUpRefusal(step);
  const s = transaction((db) => {
    db.prepare("UPDATE users SET totp_secret = NULL, totp_pending = NULL, totp_enabled = 0, totp_last_step = 0 WHERE id = ?").run(u.id);
    db.prepare("DELETE FROM recovery_codes WHERE user_id = ?").run(u.id);
    destroyAllSessions(u.id, step.session.idHash);
    return rotateSession(step.session.idHash, false);
  });
  if (!s) return fail(401, "Sign in again.");
  notify(u.email, "totpOff");
  audit("totp_disabled", req, u.id);
  return setSessionCookie(json({ ok: true }), s.token, s.maxAge);
}

async function changePassword(req: NextRequest) {
  const b = await guardedBody(req); if (isResponse(b)) return b;
  const first = requireRecentAuth(req); if (first.kind !== "OK") return stepUpRefusal(first);
  const { user } = first.session;
  if (!hit(`sensitive:${user.id}`, 5, WINDOW)) return fail(429, "Too many attempts. Try again in a few minutes.");
  const u = userById(user.id)!, { current: cur, next } = Change.parse(b);
  if (cur && passwordTooLong(cur)) return fail(400, TOO_LONG);
  if (!cur || !next || !(await verifyPassword(cur, u.pw_hash))) { audit("password_change_denied", req, u.id); return fail(401, "Current password is incorrect."); }
  const problem = passwordProblem(next, u.email, u.name);
  if (problem) return fail(400, problem);
  if (await isBreached(next)) return fail(400, BREACHED);
  return replacePassword(req, u, next, () => requireRecentAuth(req).kind === "OK");
}

async function replacePassword(req: NextRequest, u: UserRow, next: string, stillAllowed: () => boolean) {
  const hash = await hashPassword(next);
  // The session may have been signed out while the hashing ran. Nothing is awaited from here to the write.
  if (!stillAllowed()) return fail(401, "Sign in again.");
  // Only over the password that was checked: of two changes made at once, the second is refused instead of overwriting the first.
  const changed = transaction((db) => {
    if (Number(db.prepare("UPDATE users SET pw_hash = ? WHERE id = ? AND pw_hash = ?").run(hash, u.id, u.pw_hash).changes) !== 1) return false;
    destroyAllSessions(u.id); // every device is signed out, this one included, and a new session replaces it
    db.prepare("DELETE FROM pending_emails WHERE user_id = ?").run(u.id); // a change of address asked for before is dropped
    return true;
  });
  if (!changed) return fail(409, "The password was changed just now. Sign in again.");
  notify(u.email, "password");
  audit("password_changed", req, u.id);
  return signedIn(req, userById(u.id)!);
}

/** Finishes a sign-in that was held because the password is in a known leak. */
async function passwordReset(req: NextRequest) {
  const b = await guardedBody(req); if (isResponse(b)) return b;
  const sess = readSession(req);
  if (!sess || sess.stage !== "reset") return fail(401, "Sign in again.");
  if (!hit(`reset:${sess.user.id}`, 10, WINDOW)) return fail(429, "Too many attempts. Try again in a few minutes.");
  const u = userById(sess.user.id)!, next = str(b.next, 8_192);
  if (!next) return fail(400, "Enter a new password.");
  const problem = passwordProblem(next, u.email, u.name);
  if (problem) return fail(400, problem);
  if (await verifyPassword(next, u.pw_hash)) return fail(400, "Choose a password you have not been using here.");
  if (await isBreached(next)) return fail(400, BREACHED);
  return replacePassword(req, u, next, () => readSession(req)?.stage === "reset");
}

const POST: Record<string, (r: NextRequest) => Promise<Response>> = { signup, confirm, login, "login-totp": loginTotp, logout, "totp-setup": totpSetup, "totp-enable": totpEnable, "totp-disable": totpDisable, password: changePassword, "password-reset": passwordReset, reauth, "email-change": emailChange, "email-confirm": emailConfirm, "oidc-nonce": oidcNonce, "oidc-link": oidcLink, "oidc-unlink": oidcUnlink, "oidc-login": oidcLogin };

export async function POST_(req: NextRequest, ctx: { params: Promise<{ action: string }> }) {
  if (!ENABLED()) return fail(404, "Not found.");
  const { action } = await ctx.params;
  const h = Object.hasOwn(POST, action) ? POST[action] : null;
  if (!h) return fail(404, "Not found.");
  try { return await h(req); } catch (err) { console.error("auth error", err instanceof Error ? err.name : "error"); return fail(500, "Something went wrong."); }
}
export { POST_ as POST };

export async function GET(req: NextRequest, ctx: { params: Promise<{ action: string }> }) {
  const { action } = await ctx.params;
  if (action !== "session") return fail(404, "Not found.");
  if (!ENABLED()) return json({ ok: true, enabled: false });
  try { return await session(req); } catch { return fail(500, "Something went wrong."); }
}
