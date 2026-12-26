import { NextRequest } from "next/server";
import { z } from "zod";
import { timingSafeEqualStrings } from "@/lib/crypto/constant-time";
import { audit } from "@/server/audit";
import { clearSessionCookie, consumeSession, hashRecovery, useRecoveryCode as consumeRecoveryCode, newId, noteMfaFailure, normaliseEmail, openSession, readPending, requireFull, requireRecentAuth, recoveryKey, revokeAll, destroySession, setDeviceCookie, setPendingCookie, setSessionCookie, validEmail, type Session } from "@/server/auth";
import { humanVerified } from "@/server/bot";
import { BREACHED, BREACH_UNKNOWN, breachCheck } from "@/server/breach";
import { getDb, transaction } from "@/server/db";
import { appOrigin, clientIp, fail, guardedBody, json } from "@/server/http";
import { blocked, clearRate, hit, refund } from "@/server/limits";
import { passwordLogin, resetRequired, userByEmail, userById, type LoginOutcome, type UserRow } from "@/server/login";
import { confirmLink, mailConfigured, resetLink, sendMail } from "@/server/mail";
import { listPasskeys, loginOptions, register, registrationOptions, removePasskey, verifyLogin } from "@/server/passkey";
import { Busy, dummyHash, hashPassword, passwordProblem, verifyPassword } from "@/server/password";
import { schemas } from "@/server/schemas";
import { keyed, open, seal, sealedWithPrevious } from "@/server/secrets";
import { dropTokens, issueToken, peekToken, redeem } from "@/server/tokens";
import { newRecoveryCodes, newSecret, otpauthUri, verifyTotp } from "@/server/totp";

/**
 * Login server. Sign-in, sign-up and password reset answer with the same shape and wording whether or not an account exists, take
 * a similar time either way, and are rate limited by account, by address and overall before any password work.
 * Server login is on only when OVERBILL_SERVER_AUTH=1; otherwise the app keeps its browser-only profile.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ENABLED = () => process.env.OVERBILL_SERVER_AUTH === "1";
const BAD = "Email or password is incorrect.";
const WINDOW = 15 * 60_000;
const LINK_MS = 3_600_000;
const TOO_MANY = "Too many attempts. Try again in a few minutes.";
const BOT = "Complete the check that you are not a robot, then try again.";
const SENT = "If that address has an account, a link to reset the password is on its way.";

/** Without a trusted proxy every visitor looks the same, so per-address limits would be shared by everyone. */
const addressKey = (req: NextRequest) => keyed("ip", clientIp(req));
const hasAddress = (req: NextRequest) => clientIp(req) !== "direct";
const publicUser = (u: { email: string; name: string; totpEnabled?: boolean; totp_enabled?: number }) => ({ email: u.email, name: u.name, totpEnabled: u.totpEnabled ?? u.totp_enabled === 1 });

/** The one place a sign-in result becomes a reply. */
function reply(o: LoginOutcome, extra: Record<string, unknown> = {}): Response {
  switch (o.kind) {
    case "AUTHENTICATED": {
      const u = userById(o.userId)!;
      return setDeviceCookie(setSessionCookie(json({ ok: true, stage: "full", user: publicUser(u), ...extra }), o.token, o.maxAge), u);
    }
    case "MFA_REQUIRED": return setPendingCookie(json({ ok: true, stage: "mfa" }), o.token, o.maxAge);
    case "PASSWORD_COMPROMISED_RESET_REQUIRED": return setPendingCookie(json({ ok: true, stage: "reset", code: "PASSWORD_COMPROMISED_RESET_REQUIRED" }), o.token, o.maxAge);
    case "DENIED":
      if (o.code === "RATE_LIMITED") return fail(429, TOO_MANY);
      if (o.code === "BOT_CHECK_REQUIRED") return fail(403, BOT, { code: o.code });
      return fail(401, BAD);
    default: { const never: never = o; return never; }
  }
}
const signedIn = (req: NextRequest, u: UserRow, extra?: Record<string, unknown>) => reply(openSession(req, u.id), extra);

/** A route: its body is checked against one strict shape before the handler sees anything. */
const route = <S extends z.ZodType>(schema: S, run: (req: NextRequest, body: z.output<S>) => Promise<Response> | Response) =>
  async (req: NextRequest) => { const b = await guardedBody(req, schema); return b.kind === "REFUSED" ? b.response : run(req, b.data); };
/** A route for someone signed in. */
const signedInRoute = <S extends z.ZodType>(schema: S, run: (req: NextRequest, body: z.output<S>, sess: Session) => Promise<Response> | Response) =>
  route(schema, (req, body) => { const sess = requireFull(req); return sess ? run(req, body, sess) : fail(401, "Sign in first."); });
/** A route that changes how the account is protected: the proof of identity must be recent. */
const sensitiveRoute = <S extends z.ZodType>(schema: S, run: (req: NextRequest, body: z.output<S>, sess: Session) => Promise<Response> | Response) =>
  route(schema, (req, body) => {
    const a = requireRecentAuth(req);
    switch (a.kind) {
      case "OK": return run(req, body, a.session);
      case "UNAUTHENTICATED": return fail(401, "Sign in first.");
      case "STEP_UP_REQUIRED": return fail(403, "Confirm your password to continue.", { code: "STEP_UP_REQUIRED" });
      default: { const never: never = a; return never; }
    }
  });

/** Counts a password guess by someone already signed in, checks it, and gives the count back when it was right. */
async function ownPassword(userId: string, pw: string): Promise<"ok" | "wrong" | "limited"> {
  const key = `sensitive:${userId}`;
  if (!hit(key, 5, WINDOW)) return "limited";
  let right: boolean;
  try { right = await verifyPassword(pw, userById(userId)!.pw_hash); } catch (err) { if (err instanceof Busy) refund(key); throw err; }
  if (!right) return "wrong";
  refund(key);
  return "ok";
}

/** Slow work (hashing, the leak check) leaves time for "log out all devices" or a password change. Ask again before acting. */
const revokedMeanwhile = () => fail(401, "Sign in again.");

/** True while nobody owns this server and claiming it takes the setup code: always in production, elsewhere when one is set. */
const setupCodeNeeded = () => (!!process.env.OVERBILL_SETUP_CODE || process.env.NODE_ENV === "production") && !getDb().prepare("SELECT 1 FROM users LIMIT 1").get();

const signup = route(schemas.signup, async (req, f) => {
  const db = getDb();
  const count = (db.prepare("SELECT COUNT(*) AS c FROM users").get() as { c: number }).c;
  const others = process.env.OVERBILL_ALLOW_SIGNUP === "1" && mailConfigured();
  // A private installation: the first person to sign up owns it. Others need the owner to open sign-up (OVERBILL_ALLOW_SIGNUP=1).
  if (count > 0 && !others) return fail(403, "Sign-up is closed on this server.");
  // Without this, whoever reached a fresh server first would own it.
  const claiming = setupCodeNeeded();
  if (claiming) {
    const want = process.env.OVERBILL_SETUP_CODE;
    if (!want) return fail(503, "This server has no owner yet. Set OVERBILL_SETUP_CODE in its settings, restart it, and sign up with that code.");
    if (!timingSafeEqualStrings(f.setupCode ?? "", want)) {
      if (hit(`setup:log:${addressKey(req)}`, 20, 3_600_000)) audit("setup_code_denied", req); // capped: the log is never pruned
      return fail(403, "Enter the setup code from the server's settings.");
    }
  }
  // The bot check comes before the sign-up count, so requests that fail it cannot use up everyone's allowance.
  if (!(await humanVerified(req, f.challenge))) {
    if (hit(`bot:log:${addressKey(req)}`, hasAddress(req) ? 20 : 200, 3_600_000)) audit("bot_check_failed", req);
    return fail(403, BOT, { code: "BOT_CHECK_REQUIRED" });
  }
  // The owner holding the setup code is not held back by what strangers have used.
  if (!claiming && (!hit(`signup:ip:${addressKey(req)}`, hasAddress(req) ? 5 : 30, 3_600_000) || !hit("global:signup", 100, 3_600_000))) return fail(429, "Too many attempts. Try again later.");
  const e = normaliseEmail(f.email), name = f.name, pw = f.password;
  if (!validEmail(e)) return fail(400, "Enter a valid email address.");
  const problem = passwordProblem(pw, e, name);
  if (problem) return fail(400, problem);
  const leak = await breachCheck(pw);
  if (leak !== "clean") return leak === "breached" ? fail(400, BREACHED) : fail(503, BREACH_UNKNOWN);
  const hash = await hashPassword(pw); // done even for a taken address, so timing says nothing
  const id = newId();
  // The owner's account is made at once. "Is there no account yet?" is part of the insert, so two requests cannot both be first.
  const first = Number(db.prepare("INSERT INTO users (id, email, name, pw_hash, created_at) SELECT ?, ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM users)").run(id, e, name, hash, Date.now()).changes) === 1;
  if (first) { audit("signup", req, id); return signedIn(req, userById(id)!); }
  if (!others) return fail(403, "Sign-up is closed on this server.");
  // Everyone else confirms by email. Taken or not, the reply is the same; only the owner of the inbox learns which.
  if (hit(`signup:mail:${keyed("identifier", e)}`, 3, 3_600_000)) {
    if (userByEmail(e)) {
      audit("signup_duplicate", req, undefined, { email: e });
      void sendMail(e, "Your Overbill account", "Someone asked to sign up with this address, which already has an Overbill account. If it was you, log in as usual. If not, you can ignore this.");
    } else {
      const token = issueToken("confirm", LINK_MS, { payload: JSON.stringify({ email: e, name, hash }) });
      audit("signup_pending", req, undefined, { email: e });
      void sendMail(e, "Confirm your Overbill account", `Open this link within an hour and enter the password you chose:\n\n${confirmLink(token)}\n\nIf you did not sign up, ignore this. No account is made without that password.`);
    }
  }
  return json({ ok: true, stage: "verify" });
});

/** The emailed link alone is not enough: the password chosen at sign-up is asked for, so nobody can plant an account on someone else. */
const confirm = route(schemas.confirm, async (req, { token, password }) => {
  const bad = () => fail(401, "That link or password is not right, or the link has expired.");
  const kIp = `confirm:ip:${addressKey(req)}`, kToken = `confirm:${keyed("confirm", token)}`;
  if (!hit(kIp, hasAddress(req) ? 20 : 200, WINDOW) || !hit(kToken, 5, WINDOW)) return fail(429, TOO_MANY);
  const seen = peekToken("confirm", token);
  const p = seen?.payload ? (JSON.parse(seen.payload) as { email: string; name: string; hash: string }) : null;
  let ok: boolean;
  try { ok = await verifyPassword(password, p?.hash ?? (await dummyHash())); } catch (err) { if (err instanceof Busy) { refund(kIp); refund(kToken); } throw err; }
  if (!p || !ok || !redeem("confirm", token)) return bad();
  const id = newId();
  const added = Number(getDb().prepare("INSERT OR IGNORE INTO users (id, email, name, pw_hash, created_at) VALUES (?, ?, ?, ?, ?)").run(id, p.email, p.name, p.hash, Date.now()).changes) === 1;
  if (!added) return bad();
  audit("signup", req, id);
  return signedIn(req, userById(id)!);
});

const login = route(schemas.login, async (req, f) => reply(await passwordLogin(req, f.email, f.password, f.challenge)));

const loginTotp = route(schemas.loginTotp, (req, f) => {
  const sess = readPending(req);
  if (!sess || (sess.stage !== "mfa" && sess.stage !== "mfa-reset")) return fail(401, "Sign in again.");
  const code = f.code.trim(), u = userById(sess.user.id)!;
  // Across sessions too: signing in again must not buy five more guesses without end.
  if (blocked(`mfa:acct:${u.id}`, 20)) return fail(429, "Too many attempts. Try again later.");
  const sixDigit = /^\d{6}$/.test(code), kMfa = `fail:mfa:${u.id}`;
  // Five tries per pending session is not enough alone: signing in again starts a new one. This cap follows the account.
  // Recovery codes are too long to guess, so they stay usable while it is closed.
  if (sixDigit && blocked(kMfa, 10)) { audit("mfa_throttled", req, u.id); return fail(429, "Too many wrong codes. Try again in an hour, or use a recovery code."); }
  if (!(sixDigit ? spendTotp(u, code) : spendRecovery(req, u.id, code))) {
    if (sixDigit) hit(kMfa, 10, 3_600_000);
    hit(`mfa:acct:${u.id}`, 20, 3_600_000);
    audit("mfa_failed", req, u.id);
    return noteMfaFailure(sess.idHash) ? fail(401, "That code is not right.") : clearSessionCookie(fail(401, "Too many wrong codes. Sign in again."));
  }
  clearRate(kMfa);
  if (!consumeSession(sess.idHash)) return fail(401, "Sign in again.");
  if (sess.stage === "mfa-reset") return reply(resetRequired(req, u.id));
  audit("login", req, u.id);
  return signedIn(req, u);
});
/** A code works once: the step only ever moves forward, decided by the update itself. */
function spendTotp(u: UserRow, code: string): boolean {
  const secret = u.totp_secret ? open(u.totp_secret, `totp|${u.id}`) : null;
  const step = secret ? verifyTotp(secret, code, u.totp_last_step) : null;
  if (secret && step !== null && sealedWithPrevious(u.totp_secret!, `totp|${u.id}`)) getDb().prepare("UPDATE users SET totp_secret = ? WHERE id = ?").run(seal(secret, `totp|${u.id}`), u.id);
  return step !== null && Number(getDb().prepare("UPDATE users SET totp_last_step = ? WHERE id = ? AND totp_last_step < ?").run(step, u.id, step).changes) === 1;
}
/** A recovery code is deleted as it is used. */
function spendRecovery(req: NextRequest, userId: string, code: string): boolean {
  const used = consumeRecoveryCode(userId, code);
  if (used) audit("recovery_code_used", req, userId);
  return used;
}

const logout = route(schemas.empty, (req) => {
  const sess = requireFull(req) ?? readPending(req);
  if (sess) { destroySession(sess.idHash); audit("logout", req, sess.user.id); }
  return clearSessionCookie(json({ ok: true }));
});

const logoutAll = signedInRoute(schemas.empty, (req, _b, sess) => {
  revokeAll(sess.user.id);
  audit("logout_all", req, sess.user.id);
  return clearSessionCookie(json({ ok: true }));
});

/** Proves identity again for account changes: the password, and the code too when two-step is on. */
const reauth = signedInRoute(schemas.reauth, async (req, f, sess) => {
  const checked = await ownPassword(sess.user.id, f.password);
  if (checked === "limited") return fail(429, TOO_MANY);
  if (!requireFull(req)) return revokedMeanwhile();
  const u = userById(sess.user.id)!;
  // Only after the password: a typo there must not use up a recovery code or the current authenticator code.
  const second = checked === "ok" && (!u.totp_enabled || (!!f.code && (/^\d{6}$/.test(f.code) ? spendTotp(u, f.code) : spendRecovery(req, u.id, f.code))));
  if (!second) {
    if (checked === "ok") hit(`sensitive:${u.id}`, 5, WINDOW);
    audit("step_up_failed", req, u.id);
    return fail(401, u.totp_enabled ? "Password or code is not right." : "Password is incorrect.");
  }
  audit("step_up", req, u.id);
  return signedIn(req, u);
});

const totpSetup = sensitiveRoute(schemas.password, async (req, { password }, sess) => {
  // A borrowed session must not be able to swap in its own authenticator: turning it off comes first.
  if (sess.user.totpEnabled) return fail(409, "Two-factor sign-in is already on. Turn it off first.");
  const checked = await ownPassword(sess.user.id, password);
  if (checked === "limited") return fail(429, TOO_MANY);
  if (checked === "wrong") { audit("totp_setup_denied", req, sess.user.id); return fail(401, "Password is incorrect."); }
  if (!requireFull(req)) return revokedMeanwhile();
  const secret = newSecret();
  getDb().prepare("UPDATE users SET totp_pending = ? WHERE id = ?").run(seal(secret, `totp|${sess.user.id}`), sess.user.id);
  return json({ ok: true, secret, uri: otpauthUri(secret, sess.user.email) });
});

const totpEnable = sensitiveRoute(schemas.enableTotp, (req, f, sess) => {
  if (!hit(`totp-enable:${sess.user.id}`, 10, WINDOW)) return fail(429, TOO_MANY);
  if (sess.user.totpEnabled) return fail(409, "Two-factor sign-in is already on. Turn it off first.");
  const u = userById(sess.user.id)!;
  const secret = u.totp_pending ? open(u.totp_pending, `totp|${u.id}`) : null;
  const step = secret ? verifyTotp(secret, f.code.trim(), 0) : null;
  if (!secret || step === null) return fail(400, "That code is not right. Check the time on your phone and try again.");
  const codes = newRecoveryCodes(), db = getDb();
  transaction(() => {
    db.prepare("UPDATE users SET totp_secret = ?, totp_pending = NULL, totp_enabled = 1, totp_last_step = ? WHERE id = ?").run(seal(secret, `totp|${u.id}`), step, u.id);
    db.prepare("DELETE FROM recovery_codes WHERE user_id = ?").run(u.id);
    for (const c of codes) db.prepare("INSERT INTO recovery_codes (user_id, code_hash) VALUES (?, ?)").run(u.id, hashRecovery(c));
    revokeAll(u.id); // devices that signed in without the second factor are signed out; this one gets a new session
  });
  audit("totp_enabled", req, u.id);
  return signedIn(req, userById(u.id)!, { recoveryCodes: codes }); // shown once; only their hashes are kept
});

const totpDisable = sensitiveRoute(schemas.password, async (req, { password }, sess) => {
  const checked = await ownPassword(sess.user.id, password);
  if (checked === "limited") return fail(429, TOO_MANY);
  if (checked === "wrong") { audit("totp_disable_denied", req, sess.user.id); return fail(401, "Password is incorrect."); }
  if (!requireFull(req)) return revokedMeanwhile();
  const db = getDb(), id = sess.user.id;
  transaction(() => {
    db.prepare("UPDATE users SET totp_secret = NULL, totp_pending = NULL, totp_enabled = 0, totp_last_step = 0 WHERE id = ?").run(id);
    db.prepare("DELETE FROM recovery_codes WHERE user_id = ?").run(id);
    revokeAll(id);
  });
  audit("totp_disabled", req, id);
  return signedIn(req, userById(id)!);
});

/** Why a new password is refused, as a reply, or null when it is fine. */
async function refuseNew(next: string, u: UserRow): Promise<Response | null> {
  const problem = passwordProblem(next, u.email, u.name);
  if (problem) return fail(400, problem);
  if (await verifyPassword(next, u.pw_hash)) return fail(400, "Choose a password you have not been using here.");
  const leak = await breachCheck(next);
  return leak === "clean" ? null : leak === "breached" ? fail(400, BREACHED) : fail(503, BREACH_UNKNOWN);
}
/** Stores a new password and signs every device out. Only over the password that was checked, so of two changes made at once one is refused. */
function storePassword(u: UserRow, hash: string): boolean {
  return transaction(() => {
    if (Number(getDb().prepare("UPDATE users SET pw_hash = ? WHERE id = ? AND pw_hash = ?").run(hash, u.id, u.pw_hash).changes) !== 1) return false;
    revokeAll(u.id);
    dropTokens("reset", u.id);
    return true;
  });
}
async function replacePassword(req: NextRequest, u: UserRow, next: string, stillAllowed: () => Session | null) {
  const hash = await hashPassword(next);
  if (!stillAllowed()) return revokedMeanwhile();
  if (!storePassword(u, hash)) return fail(409, "The password was changed just now. Sign in again.");
  audit("password_changed", req, u.id);
  return signedIn(req, userById(u.id)!);
}

const changePassword = sensitiveRoute(schemas.changePassword, async (req, { current, next }, sess) => {
  const u = userById(sess.user.id)!;
  const checked = await ownPassword(u.id, current);
  if (checked === "limited") return fail(429, TOO_MANY);
  if (checked === "wrong") { audit("password_change_denied", req, u.id); return fail(401, "Current password is incorrect."); }
  return (await refuseNew(next, u)) ?? replacePassword(req, u, next, () => requireFull(req));
});

/** Finishes a sign-in that was held because the password is in a known leak. */
const forcedReset = route(schemas.forcedReset, async (req, { next }) => {
  const sess = readPending(req);
  if (!sess || sess.stage !== "reset") return fail(401, "Sign in again.");
  if (!hit(`reset:${sess.user.id}`, 10, WINDOW)) return fail(429, TOO_MANY);
  const u = userById(sess.user.id)!;
  return (await refuseNew(next, u)) ?? replacePassword(req, u, next, () => readPending(req));
});

const forgot = route(schemas.forgot, async (req, f) => {
  if (!mailConfigured()) return fail(501, "This server cannot send email. Ask whoever runs it to reset your password.");
  if (!hit(`forgot:ip:${addressKey(req)}`, hasAddress(req) ? 10 : 60, 3_600_000)) return fail(429, TOO_MANY);
  if (!(await humanVerified(req, f.challenge))) { audit("bot_check_failed", req); return fail(403, BOT, { code: "BOT_CHECK_REQUIRED" }); }
  const e = normaliseEmail(f.email);
  if (hit(`forgot:mail:${keyed("identifier", e)}`, 3, 3_600_000)) {
    const u = userByEmail(e);
    audit("password_reset_requested", req, u?.id, { email: e });
    if (u) void sendMail(u.email, "Reset your Overbill password", `Open this link within an hour to choose a new password:\n\n${resetLink(issueToken("reset", LINK_MS, { userId: u.id }))}\n\nIf you did not ask for this, ignore it. Your password has not changed.`);
  }
  return json({ ok: true, message: SENT });
});

/** Sets a new password from an emailed link. It signs nobody in: two-step sign-in still applies at the next log-in. */
const forgotConfirm = route(schemas.forgotConfirm, async (req, { token, next }) => {
  const bad = () => fail(400, "That link has been used or has expired. Ask for a new one.");
  if (!hit(`forgot-confirm:ip:${addressKey(req)}`, hasAddress(req) ? 20 : 200, WINDOW)) return fail(429, TOO_MANY);
  const seen = peekToken("reset", token);
  const u = seen?.user_id ? userById(seen.user_id) : undefined;
  if (!u) return bad();
  const refusal = await refuseNew(next, u);
  if (refusal) return refusal;
  const hash = await hashPassword(next);
  // Spent here, with nothing awaited before the password is written: of simultaneous uses, one wins.
  if (!redeem("reset", token) || !storePassword(u, hash)) return bad();
  clearRate(`fail:acct:${keyed("identifier", u.email)}`); // a lockout from guesses at the old password must not outlive it
  audit("password_reset", req, u.id);
  return clearSessionCookie(json({ ok: true, stage: "none" }));
});

const passkeyRegisterOptions = sensitiveRoute(schemas.empty, async (req, _b, sess) => json({ ok: true, options: await registrationOptions(appOrigin(req)!, sess.user) }));

const passkeyRegister = sensitiveRoute(schemas.passkeyRegister, async (req, f, sess) => {
  if (!hit(`passkey-add:${sess.user.id}`, 10, WINDOW)) return fail(429, TOO_MANY);
  const done = await register(appOrigin(req)!, sess.user.id, f.response as Parameters<typeof register>[2], f.name ?? "Passkey");
  if (!done) { audit("passkey_failed", req, sess.user.id); return fail(400, "That passkey could not be added. Try again."); }
  if (!requireFull(req)) { removePasskey(sess.user.id, f.response.id); return revokedMeanwhile(); }
  revokeAll(sess.user.id);
  audit("passkey_registered", req, sess.user.id);
  return signedIn(req, userById(sess.user.id)!);
});

const passkeyList = signedInRoute(schemas.empty, (_req, _b, sess) => json({ ok: true, passkeys: listPasskeys(sess.user.id) }));

const passkeyRemove = sensitiveRoute(schemas.passkeyRemove, (req, f, sess) => {
  if (!removePasskey(sess.user.id, f.id)) return fail(404, "Not found.");
  revokeAll(sess.user.id);
  audit("passkey_removed", req, sess.user.id);
  return signedIn(req, userById(sess.user.id)!);
});

const passkeyLoginOptions = route(schemas.empty, async (req) => {
  if (!hit(`passkey:ip:${addressKey(req)}`, hasAddress(req) ? 30 : 600, WINDOW)) return fail(429, TOO_MANY);
  return json({ ok: true, options: await loginOptions(appOrigin(req)!) });
});

const passkeyLogin = route(schemas.passkeyLogin, async (req, f) => {
  const kFail = `fail:passkey:${addressKey(req)}`, max = hasAddress(req) ? 20 : 300;
  if (blocked(kFail, max)) return fail(429, TOO_MANY);
  const userId = await verifyLogin(appOrigin(req)!, f.response as Parameters<typeof verifyLogin>[1]);
  if (!userId) { hit(kFail, max, WINDOW); audit("passkey_failed", req); return fail(401, "That passkey was not accepted."); }
  audit("passkey_used", req, userId);
  return reply(openSession(req, userId));
});

const POST: Record<string, (r: NextRequest) => Promise<Response>> = {
  signup, confirm, login, "login-totp": loginTotp, logout, "logout-all": logoutAll, reauth,
  "totp-setup": totpSetup, "totp-enable": totpEnable, "totp-disable": totpDisable,
  password: changePassword, "password-reset": forcedReset, forgot, "forgot-confirm": forgotConfirm,
  "passkey-register-options": passkeyRegisterOptions, "passkey-register": passkeyRegister, "passkey-list": passkeyList, "passkey-remove": passkeyRemove,
  "passkey-login-options": passkeyLoginOptions, "passkey-login": passkeyLogin,
};

export async function POST_(req: NextRequest, ctx: { params: Promise<{ action: string }> }) {
  if (!ENABLED()) return fail(404, "Not found.");
  const { action } = await ctx.params;
  const h = Object.hasOwn(POST, action) ? POST[action] : null;
  if (!h) return fail(404, "Not found.");
  // On every request, so that after a secret rotation the key is sealed again while the old secret is still set.
  try { recoveryKey(); } catch (err) { console.error("auth error", err instanceof Error ? err.message : "error"); }
  try { return await h(req); } catch (err) {
    if (err instanceof Busy) return fail(503, "The server is busy. Try again shortly.");
    console.error("auth error", err instanceof Error ? err.name : "error");
    return fail(500, "Something went wrong.");
  }
}
export { POST_ as POST };

function session(req: NextRequest) {
  const full = requireFull(req);
  if (full) return json({ ok: true, enabled: true, stage: "full", user: publicUser(full.user) });
  const stage = readPending(req)?.stage;
  return json({ ok: true, enabled: true, stage: stage === undefined ? "none" : stage === "reset" ? "reset" : "mfa", ...(setupCodeNeeded() ? { setup: true } : {}) });
}

export async function GET(req: NextRequest, ctx: { params: Promise<{ action: string }> }) {
  const { action } = await ctx.params;
  if (action !== "session") return fail(404, "Not found.");
  if (!ENABLED()) return json({ ok: true, enabled: false });
  try { return session(req); } catch { return fail(500, "Something went wrong."); }
}
