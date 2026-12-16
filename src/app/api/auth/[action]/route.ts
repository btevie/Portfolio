import { NextRequest } from "next/server";
import { getDb } from "@/server/db";
import { audit, blocked, clearRate, clearSessionCookie, createSession, destroyAllSessions, destroySession, hashRecovery, hit, newId, noteMfaFailure, normaliseEmail, readSession, requireFull, setSessionCookie, validEmail } from "@/server/auth";
import { fail, guardedBody, ipHash, isResponse, json, str } from "@/server/http";
import { dummyHash, hashPassword, MAX_PASSWORD, passwordProblem, verifyPassword } from "@/server/password";
import { open, seal } from "@/server/secrets";
import { newRecoveryCodes, newSecret, otpauthUri, verifyTotp } from "@/server/totp";

/**
 * Login server. Every route below answers with the same shape and the same wording whether or not an account exists, takes a
 * similar time either way (a real Argon2id check is always run), and is rate limited per address, per account and per pair.
 * Server login is on only when OVERBILL_SERVER_AUTH=1; otherwise the app keeps its browser-only profile.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ENABLED = () => process.env.OVERBILL_SERVER_AUTH === "1";
const BAD = "Email or password is incorrect.";
const WINDOW = 15 * 60_000;

type UserRow = { id: string; email: string; name: string; pw_hash: string; totp_secret: string | null; totp_pending: string | null; totp_enabled: number; totp_last_step: number };
const userByEmail = (email: string) => getDb().prepare("SELECT * FROM users WHERE email = ?").get(email) as UserRow | undefined;
const userById = (id: string) => getDb().prepare("SELECT * FROM users WHERE id = ?").get(id) as UserRow | undefined;
const publicUser = (u: { id: string; email: string; name: string; totpEnabled?: boolean; totp_enabled?: number }) => ({ email: u.email, name: u.name, totpEnabled: u.totpEnabled ?? u.totp_enabled === 1 });

async function signup(req: NextRequest) {
  const b = await guardedBody(req); if (isResponse(b)) return b;
  const db = getDb();
  const count = (db.prepare("SELECT COUNT(*) AS c FROM users").get() as { c: number }).c;
  // A private installation: the first person to sign up owns it. Others need the owner to open sign-up (OVERBILL_ALLOW_SIGNUP=1).
  if (count > 0 && process.env.OVERBILL_ALLOW_SIGNUP !== "1") return fail(403, "Sign-up is closed on this server.");
  if (!hit(`signup:ip:${ipHash(req)}`, 5, 3_600_000)) return fail(429, "Too many attempts. Try again later.");
  const email = str(b.email, 254), name = str(b.name, 100)?.trim(), pw = str(b.password, MAX_PASSWORD + 1);
  if (!email || !name || !pw) return fail(400, "Enter your name, email and a password.");
  const e = normaliseEmail(email);
  if (!validEmail(e)) return fail(400, "Enter a valid email address.");
  const problem = passwordProblem(pw, e, name);
  if (problem) return fail(400, problem);
  const hash = await hashPassword(pw); // done even for a taken address, so timing says nothing
  const id = newId();
  try { db.prepare("INSERT INTO users (id, email, name, pw_hash, created_at) VALUES (?, ?, ?, ?, ?)").run(id, e, name, hash, Date.now()); }
  catch { audit("signup_duplicate", req); return fail(409, "That email can't be used."); }
  audit("signup", req, id);
  const s = createSession(req, id, "full");
  return setSessionCookie(json({ ok: true, stage: "full", user: publicUser({ id, email: e, name }) }), s.token, s.maxAge);
}

async function login(req: NextRequest) {
  const b = await guardedBody(req); if (isResponse(b)) return b;
  const email = str(b.email, 254), pw = str(b.password, MAX_PASSWORD + 1);
  if (!email || !pw) return fail(401, BAD);
  const e = normaliseEmail(email), ip = ipHash(req);
  const kPair = `fail:pair:${e}:${ip}`, kAcct = `fail:acct:${e}`, kIp = `fail:ip:${ip}`;
  // Checked before any password work: a locked pair, a hammered account or a noisy address is turned away at once.
  if (blocked(kPair, 5) || blocked(kAcct, 25) || blocked(kIp, 40) || !hit(`login:ip:${ip}`, 60, WINDOW)) { audit("login_throttled", req); return fail(429, "Too many attempts. Try again in a few minutes."); }
  const u = userByEmail(e);
  const ok = await verifyPassword(pw, u?.pw_hash ?? (await dummyHash())); // always runs, found or not
  if (!u || !ok) {
    hit(kPair, 5, WINDOW); hit(kAcct, 25, 3_600_000); hit(kIp, 40, WINDOW);
    audit("login_failed", req, u?.id);
    return fail(401, BAD);
  }
  clearRate(kPair);
  const s = createSession(req, u.id, u.totp_enabled ? "mfa" : "full");
  audit(u.totp_enabled ? "login_password_ok" : "login", req, u.id);
  return setSessionCookie(json({ ok: true, stage: u.totp_enabled ? "mfa" : "full", ...(u.totp_enabled ? {} : { user: publicUser(u) }) }), s.token, s.maxAge);
}

async function loginTotp(req: NextRequest) {
  const b = await guardedBody(req); if (isResponse(b)) return b;
  const sess = readSession(req);
  if (!sess || sess.stage !== "mfa") return fail(401, "Sign in again.");
  const code = str(b.code, 40)?.trim();
  if (!code) return fail(400, "Enter the code.");
  const u = userById(sess.user.id)!;
  let good = false;
  if (/^\d{6}$/.test(code) && u.totp_secret) {
    const secret = open(u.totp_secret, `totp|${u.id}`);
    const step = secret ? verifyTotp(secret, code, u.totp_last_step) : null;
    if (step !== null) { good = true; getDb().prepare("UPDATE users SET totp_last_step = ? WHERE id = ?").run(step, u.id); } // a code works once
  } else {
    // A recovery code: deleted as it is used.
    const r = getDb().prepare("DELETE FROM recovery_codes WHERE user_id = ? AND code_hash = ?").run(u.id, hashRecovery(code));
    good = Number(r.changes) === 1;
    if (good) audit("recovery_code_used", req, u.id);
  }
  if (!good) {
    audit("mfa_failed", req, u.id);
    return noteMfaFailure(sess.idHash) ? fail(401, "That code is not right.") : clearSessionCookie(fail(401, "Too many wrong codes. Sign in again."));
  }
  destroySession(sess.idHash); // the half-signed-in session is replaced by a new full one
  const s = createSession(req, u.id, "full");
  audit("login", req, u.id);
  return setSessionCookie(json({ ok: true, stage: "full", user: publicUser(u) }), s.token, s.maxAge);
}

async function logout(req: NextRequest) {
  const b = await guardedBody(req); if (isResponse(b)) return b;
  const sess = readSession(req);
  if (sess) { destroySession(sess.idHash); audit("logout", req, sess.user.id); }
  return clearSessionCookie(json({ ok: true }));
}

async function session(req: NextRequest) {
  const sess = readSession(req);
  return json({ ok: true, enabled: true, stage: sess?.stage ?? "none", ...(sess?.stage === "full" ? { user: publicUser(sess.user) } : {}) });
}

async function totpSetup(req: NextRequest) {
  const b = await guardedBody(req); if (isResponse(b)) return b;
  const sess = requireFull(req); if (!sess) return fail(401, "Sign in first.");
  const secret = newSecret();
  getDb().prepare("UPDATE users SET totp_pending = ? WHERE id = ?").run(seal(secret, `totp|${sess.user.id}`), sess.user.id);
  return json({ ok: true, secret, uri: otpauthUri(secret, sess.user.email) });
}

async function totpEnable(req: NextRequest) {
  const b = await guardedBody(req); if (isResponse(b)) return b;
  const sess = requireFull(req); if (!sess) return fail(401, "Sign in first.");
  if (!hit(`totp-enable:${sess.user.id}`, 10, WINDOW)) return fail(429, "Too many attempts. Try again in a few minutes.");
  const u = userById(sess.user.id)!, code = str(b.code, 10)?.trim() ?? "";
  const secret = u.totp_pending ? open(u.totp_pending, `totp|${u.id}`) : null;
  const step = secret ? verifyTotp(secret, code, 0) : null;
  if (!secret || step === null) return fail(400, "That code is not right. Check the time on your phone and try again.");
  const codes = newRecoveryCodes(), db = getDb();
  db.prepare("UPDATE users SET totp_secret = ?, totp_pending = NULL, totp_enabled = 1, totp_last_step = ? WHERE id = ?").run(seal(secret, `totp|${u.id}`), step, u.id);
  db.prepare("DELETE FROM recovery_codes WHERE user_id = ?").run(u.id);
  for (const c of codes) db.prepare("INSERT INTO recovery_codes (user_id, code_hash) VALUES (?, ?)").run(u.id, hashRecovery(c));
  audit("totp_enabled", req, u.id);
  return json({ ok: true, recoveryCodes: codes }); // shown once; only their hashes are kept
}

async function totpDisable(req: NextRequest) {
  const b = await guardedBody(req); if (isResponse(b)) return b;
  const sess = requireFull(req); if (!sess) return fail(401, "Sign in first.");
  if (!hit(`sensitive:${sess.user.id}`, 5, WINDOW)) return fail(429, "Too many attempts. Try again in a few minutes.");
  const u = userById(sess.user.id)!, pw = str(b.password, MAX_PASSWORD + 1);
  if (!pw || !(await verifyPassword(pw, u.pw_hash))) { audit("totp_disable_denied", req, u.id); return fail(401, "Password is incorrect."); }
  const db = getDb();
  db.prepare("UPDATE users SET totp_secret = NULL, totp_pending = NULL, totp_enabled = 0, totp_last_step = 0 WHERE id = ?").run(u.id);
  db.prepare("DELETE FROM recovery_codes WHERE user_id = ?").run(u.id);
  audit("totp_disabled", req, u.id);
  return json({ ok: true });
}

async function changePassword(req: NextRequest) {
  const b = await guardedBody(req); if (isResponse(b)) return b;
  const sess = requireFull(req); if (!sess) return fail(401, "Sign in first.");
  if (!hit(`sensitive:${sess.user.id}`, 5, WINDOW)) return fail(429, "Too many attempts. Try again in a few minutes.");
  const u = userById(sess.user.id)!, cur = str(b.current, MAX_PASSWORD + 1), next = str(b.next, MAX_PASSWORD + 1);
  if (!cur || !next || !(await verifyPassword(cur, u.pw_hash))) { audit("password_change_denied", req, u.id); return fail(401, "Current password is incorrect."); }
  const problem = passwordProblem(next, u.email, u.name);
  if (problem) return fail(400, problem);
  getDb().prepare("UPDATE users SET pw_hash = ? WHERE id = ?").run(await hashPassword(next), u.id);
  destroyAllSessions(u.id); // every device is signed out, this one included, and a new session replaces it
  const s = createSession(req, u.id, "full");
  audit("password_changed", req, u.id);
  return setSessionCookie(json({ ok: true }), s.token, s.maxAge);
}

const POST: Record<string, (r: NextRequest) => Promise<Response>> = { signup, login, "login-totp": loginTotp, logout, "totp-setup": totpSetup, "totp-enable": totpEnable, "totp-disable": totpDisable, password: changePassword };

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
