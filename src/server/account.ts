import { randomBytes } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { audit, destroyAllSessions, hit, normaliseEmail, openSession, refund, requireFull, setSessionCookie, validEmail } from "./auth";
import { getDb, transaction } from "./db";
import { fail, guardedBody, ipHash, isResponse, json } from "./http";
import { mfaRequired, userByEmail, userById } from "./login";
import { sendMail } from "./mail";
import { notify } from "./notify";
import { issueNonce, oidcClientId, verifyIdToken } from "./oidc";
import { passwordTooLong, TOO_LONG, verifyPassword } from "./password";
import { noteNewDevice, reply } from "./reply";
import { spendSecondFactor } from "./second-factor";
import { keyed } from "./secrets";
import { requireRecentAuth, rotateSession, type StepUp } from "./step-up";

const WINDOW = 15 * 60_000;
const CHANGE_MS = 3_600_000;
const PROD = process.env.NODE_ENV === "production";
const OIDC_COOKIE = PROD ? "__Host-ob_oidc" : "ob_oidc";

const text = (max: number) => z.string().max(max).optional().catch(undefined);
const Reauth = z.object({ password: text(8_192), code: text(40) });
const EmailChange = z.object({ email: text(254) });
const EmailConfirm = z.object({ token: text(64) });
const Nonce = z.object({ purpose: z.enum(["login", "link"]).optional().catch(undefined) });
const IdToken = z.object({ idToken: text(6_000) });
const Unlink = z.object({ issuer: text(200), subject: text(255) });

export const stepUpRefusal = (s: Exclude<StepUp, { kind: "OK" }>): NextResponse =>
  s.kind === "UNAUTHENTICATED" ? fail(401, "Sign in first.") : fail(403, "Confirm it is you to make this change.", { code: "REAUTH_REQUIRED" });

/** Proves the person again (password, plus the second factor when it is on) without signing out. */
export async function reauth(req: NextRequest) {
  const b = await guardedBody(req); if (isResponse(b)) return b;
  const userId = requireFull(req)?.user.id;
  if (!userId) return fail(401, "Sign in first.");
  if (!hit(`sensitive:${userId}`, 5, WINDOW)) return fail(429, "Too many attempts. Try again in a few minutes.");
  const { password, code } = Reauth.parse(b);
  if (password && passwordTooLong(password)) return fail(400, TOO_LONG);
  const before = userById(userId)!;
  const passwordOk = !!password && (await verifyPassword(password, before.pw_hash));
  // Read again after the slow check. Nothing below is awaited.
  const u = userById(userId), idHash = requireFull(req)?.idHash;
  if (!u || !idHash || u.pw_hash !== before.pw_hash) return fail(401, "Sign in again.");
  if (!passwordOk) { audit("reauth_denied", req, u.id); return fail(401, "Password is incorrect."); }
  if (u.totp_enabled) {
    const factor = code ? spendSecondFactor(u, code.trim()) : null;
    if (!factor || factor.kind === "WRONG") { audit("reauth_denied", req, u.id); return fail(401, "That code is not right."); }
    if (factor.kind === "RECOVERY_CODE") { audit("recovery_code_used", req, u.id); notify(u.email, "recovery"); }
  }
  const s = rotateSession(idHash, true);
  if (!s) return fail(401, "Sign in again.");
  refund(`sensitive:${u.id}`);
  audit("reauth", req, u.id);
  return setSessionCookie(json({ ok: true }), s.token, s.maxAge);
}

/** Step one of changing the sign-in address: a code goes to the new inbox and a warning to the old one. Nothing changes yet. */
export async function emailChange(req: NextRequest) {
  const b = await guardedBody(req); if (isResponse(b)) return b;
  const step = requireRecentAuth(req); if (step.kind !== "OK") return stepUpRefusal(step);
  if (!process.env.OVERBILL_MAIL_WEBHOOK) return fail(409, "This server cannot send email, so the address cannot be changed.");
  const { user } = step.session;
  if (!hit(`email-change:${user.id}`, 3, CHANGE_MS)) return fail(429, "Too many attempts. Try again later.");
  const next = normaliseEmail(EmailChange.parse(b).email ?? "");
  if (!validEmail(next) || next === user.email) return fail(400, "Enter a different, valid email address.");
  notify(user.email, "emailAsked");
  audit("email_change_requested", req, user.id);
  const db = getDb();
  db.prepare("DELETE FROM pending_emails WHERE user_id = ?").run(user.id); // only the newest request can be confirmed
  if (userByEmail(next)) {
    // The same reply as for a free address; only the owner of that inbox learns it is taken.
    void sendMail(next, "Your Overbill account", "Someone tried to move another Overbill account to this address, which already has one. You can ignore this.");
  } else {
    const token = randomBytes(32).toString("base64url");
    db.prepare("INSERT INTO pending_emails (user_id, token_hash, email, expires_at) VALUES (?, ?, ?, ?)").run(user.id, keyed("email-change", token), next, Date.now() + CHANGE_MS);
    void sendMail(next, "Confirm your new Overbill address", `In Overbill, open Settings and enter this code within an hour:\n\n${token}\n\nIf you did not ask for this, ignore it.`);
  }
  return json({ ok: true });
}

/** Step two: the code from the new inbox, entered by the same account. Only now does the address change. */
export async function emailConfirm(req: NextRequest) {
  const b = await guardedBody(req); if (isResponse(b)) return b;
  const step = requireRecentAuth(req); if (step.kind !== "OK") return stepUpRefusal(step);
  const { user, idHash } = step.session;
  if (!hit(`email-confirm:${user.id}`, 10, WINDOW)) return fail(429, "Too many attempts. Try again in a few minutes.");
  const token = EmailConfirm.parse(b).token?.trim() ?? "";
  const changed = transaction((db) => {
    const p = db.prepare("DELETE FROM pending_emails WHERE user_id = ? AND token_hash = ? AND expires_at > ? RETURNING email").get(user.id, keyed("email-change", token), Date.now()) as { email: string } | undefined;
    if (!p || userByEmail(p.email)) return null;
    db.prepare("UPDATE users SET email = ? WHERE id = ?").run(p.email, user.id);
    destroyAllSessions(user.id, idHash);
    return { session: rotateSession(idHash, false), email: p.email };
  });
  if (!changed?.session) return fail(400, "That code is not right or has expired.");
  notify(user.email, "emailChanged");
  audit("email_changed", req, user.id);
  return setSessionCookie(json({ ok: true, user: { email: changed.email, name: user.name, totpEnabled: user.totpEnabled } }), changed.session.token, changed.session.maxAge);
}

export async function oidcNonce(req: NextRequest) {
  const b = await guardedBody(req); if (isResponse(b)) return b;
  if (!oidcClientId()) return fail(404, "Not found.");
  const { purpose } = Nonce.parse(b);
  if (purpose === "link") {
    const step = requireRecentAuth(req); if (step.kind !== "OK") return stepUpRefusal(step);
    return json({ ok: true, nonce: issueNonce(`link:${step.session.idHash}`) });
  }
  if (purpose !== "login") return fail(400, "Invalid request.");
  if (!hit(`oidc-nonce:ip:${ipHash(req)}`, 300, WINDOW)) return fail(429, "Too many attempts. Try again in a few minutes.");
  const browser = randomBytes(32).toString("base64url");
  const res = json({ ok: true, nonce: issueNonce(`login:${keyed("oidc-browser", browser)}`) });
  res.cookies.set(OIDC_COOKIE, browser, { httpOnly: true, secure: PROD, sameSite: "strict", path: "/", maxAge: 120 });
  return res;
}

export async function oidcLink(req: NextRequest) {
  const b = await guardedBody(req); if (isResponse(b)) return b;
  if (!oidcClientId()) return fail(404, "Not found.");
  const first = requireRecentAuth(req); if (first.kind !== "OK") return stepUpRefusal(first);
  const verified = await verifyIdToken(IdToken.parse(b).idToken ?? "", `link:${first.session.idHash}`);
  const step = requireRecentAuth(req); if (step.kind !== "OK") return stepUpRefusal(step);
  const { user } = step.session;
  if (!verified.ok) { audit("oidc_link_denied", req, user.id); return fail(401, "That Google sign-in could not be verified."); }
  const { issuer, subject } = verified;
  // One outside identity belongs to one account, and an account holds one per issuer: both are database constraints.
  const added = Number(getDb().prepare("INSERT OR IGNORE INTO identities (issuer, subject, user_id, created_at) VALUES (?, ?, ?, ?)").run(issuer, subject, user.id, Date.now()).changes) === 1;
  if (!added) { audit("oidc_link_denied", req, user.id); return fail(409, "That Google sign-in cannot be linked."); }
  notify(user.email, "linked");
  audit("oidc_linked", req, user.id);
  return json({ ok: true, identity: { issuer, subject } });
}

export async function oidcUnlink(req: NextRequest) {
  const b = await guardedBody(req); if (isResponse(b)) return b;
  const step = requireRecentAuth(req); if (step.kind !== "OK") return stepUpRefusal(step);
  const { user } = step.session, { issuer, subject } = Unlink.parse(b);
  const gone = Number(getDb().prepare("DELETE FROM identities WHERE issuer = ? AND subject = ? AND user_id = ?").run(issuer ?? "", subject ?? "", user.id).changes) === 1;
  if (!gone) return fail(404, "That sign-in is not linked to this account.");
  notify(user.email, "unlinked");
  audit("oidc_unlinked", req, user.id);
  return json({ ok: true });
}

export async function oidcLogin(req: NextRequest) {
  const b = await guardedBody(req); if (isResponse(b)) return b;
  if (!oidcClientId()) return fail(404, "Not found.");
  const denied = "That Google sign-in is not linked to an account. Log in with your password, then link it.";
  if (!hit(`oidc-login:ip:${ipHash(req)}`, 100, WINDOW)) return fail(429, "Too many attempts. Try again in a few minutes.");
  const browser = req.cookies.get(OIDC_COOKIE)?.value;
  if (!browser) return fail(401, denied);
  const verified = await verifyIdToken(IdToken.parse(b).idToken ?? "", `login:${keyed("oidc-browser", browser)}`);
  if (!verified.ok) { audit("oidc_login_denied", req); return fail(401, denied); }
  const row = getDb().prepare("SELECT user_id FROM identities WHERE issuer = ? AND subject = ?").get(verified.issuer, verified.subject) as { user_id: string } | undefined;
  const u = row ? userById(row.user_id) : undefined;
  if (!u) { audit("oidc_login_denied", req); return fail(401, denied); }
  // An outside identity replaces the password only. Two-step sign-in is still asked for.
  if (u.totp_enabled) return reply(mfaRequired(req, u.id, false));
  noteNewDevice(req, u);
  audit("login", req, u.id);
  return reply(openSession(req, u.id));
}
