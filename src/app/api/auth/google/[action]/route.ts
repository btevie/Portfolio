import { randomBytes } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { audit } from "@/server/audit";
import { openSession, requireFull, requireRecentAuth, revokeAll, setDeviceCookie, setPendingCookie, setSessionCookie, type RecentAuth } from "@/server/auth";
import { transaction } from "@/server/db";
import { googleClientId, googleDb, issueNonce, linkedTo, verifyIdToken } from "@/server/google";
import { clientIp, fail, guardedBody, json } from "@/server/http";
import { hit } from "@/server/limits";
import { mfaRequired, userById } from "@/server/login";
import { keyed } from "@/server/secrets";

/** Linking, unlinking and signing in with Google. Linking needs a recently proven session; signing in never creates an account. */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PROD = process.env.NODE_ENV === "production";
const BROWSER_COOKIE = PROD ? "__Host-ob_oidc" : "ob_oidc";
const DENIED = "That Google sign-in is not linked to an account. Log in with your password, then link it in Settings.";
const WINDOW = 15 * 60_000;
const addressKey = (req: NextRequest) => keyed("ip", clientIp(req));

const schemas = {
  nonce: z.strictObject({ purpose: z.enum(["login", "link"]) }),
  token: z.strictObject({ idToken: z.string().min(1).max(8_000) }),
  unlink: z.strictObject({ issuer: z.string().max(200), subject: z.string().max(255) }),
  empty: z.strictObject({}),
};
const refusal = (a: Exclude<RecentAuth, { kind: "OK" }>) =>
  a.kind === "UNAUTHENTICATED" ? fail(401, "Sign in first.") : fail(403, "Confirm your password to continue.", { code: "STEP_UP_REQUIRED" });

/** A change in how the account can be entered signs every other device out; this one gets a new session. */
function replaced(req: NextRequest, userId: string, extra: Record<string, unknown> = {}): Response {
  const s = openSession(req, userId);
  return setSessionCookie(json({ ok: true, ...extra }), s.token, s.maxAge);
}

async function nonce(req: NextRequest): Promise<Response> {
  const b = await guardedBody(req, schemas.nonce); if (b.kind === "REFUSED") return b.response;
  if (b.data.purpose === "link") {
    const a = requireRecentAuth(req);
    return a.kind === "OK" ? json({ ok: true, nonce: issueNonce(`link:${a.session.idHash}`) }) : refusal(a);
  }
  if (!hit(`google-nonce:ip:${addressKey(req)}`, clientIp(req) !== "direct" ? 30 : 600, WINDOW)) return fail(429, "Too many attempts. Try again in a few minutes.");
  const browser = randomBytes(32).toString("base64url");
  const res: NextResponse = json({ ok: true, nonce: issueNonce(`login:${keyed("oidc-browser", browser)}`) });
  res.cookies.set(BROWSER_COOKIE, browser, { httpOnly: true, secure: PROD, sameSite: "strict", path: "/", maxAge: 120 });
  return res;
}

async function list(req: NextRequest): Promise<Response> {
  const b = await guardedBody(req, schemas.empty); if (b.kind === "REFUSED") return b.response;
  const s = requireFull(req);
  return s ? json({ ok: true, linked: linkedTo(s.user.id) }) : fail(401, "Sign in first.");
}

async function link(req: NextRequest): Promise<Response> {
  const b = await guardedBody(req, schemas.token); if (b.kind === "REFUSED") return b.response;
  const first = requireRecentAuth(req); if (first.kind !== "OK") return refusal(first);
  const verified = await verifyIdToken(b.data.idToken, `link:${first.session.idHash}`);
  // Asked again after the slow check: a session signed out meanwhile must not still link anything.
  const a = requireRecentAuth(req); if (a.kind !== "OK") return refusal(a);
  const id = a.session.user.id;
  if (!verified.ok) { audit("identity_link_denied", req, id, { reason: verified.reason }); return fail(401, "That Google sign-in could not be verified."); }
  // One Google identity belongs to one account, and an account holds one per issuer: both are database constraints.
  const added = transaction(() => {
    if (Number(googleDb().prepare("INSERT OR IGNORE INTO identities (issuer, subject, user_id, created_at) VALUES (?, ?, ?, ?)").run(verified.issuer, verified.subject, id, Date.now()).changes) !== 1) return false;
    revokeAll(id);
    return true;
  });
  if (!added) { audit("identity_link_denied", req, id, { reason: "taken" }); return fail(409, "That Google sign-in cannot be linked."); }
  audit("identity_linked", req, id);
  return replaced(req, id, { linked: linkedTo(id) });
}

async function unlink(req: NextRequest): Promise<Response> {
  const b = await guardedBody(req, schemas.unlink); if (b.kind === "REFUSED") return b.response;
  const a = requireRecentAuth(req); if (a.kind !== "OK") return refusal(a);
  const id = a.session.user.id;
  const gone = transaction(() => {
    if (Number(googleDb().prepare("DELETE FROM identities WHERE issuer = ? AND subject = ? AND user_id = ?").run(b.data.issuer, b.data.subject, id).changes) !== 1) return false;
    revokeAll(id);
    return true;
  });
  if (!gone) return fail(404, "That sign-in is not linked to this account.");
  audit("identity_unlinked", req, id);
  return replaced(req, id, { linked: linkedTo(id) });
}

async function login(req: NextRequest): Promise<Response> {
  const b = await guardedBody(req, schemas.token); if (b.kind === "REFUSED") return b.response;
  if (!hit(`google-login:ip:${addressKey(req)}`, clientIp(req) !== "direct" ? 20 : 300, WINDOW)) return fail(429, "Too many attempts. Try again in a few minutes.");
  const browser = req.cookies.get(BROWSER_COOKIE)?.value;
  if (!browser) return fail(401, DENIED);
  const verified = await verifyIdToken(b.data.idToken, `login:${keyed("oidc-browser", browser)}`);
  if (!verified.ok) { audit("login_failed", req, undefined, { reason: verified.reason }); return fail(401, DENIED); }
  const row = googleDb().prepare("SELECT user_id FROM identities WHERE issuer = ? AND subject = ?").get(verified.issuer, verified.subject);
  const u = row ? userById(String(row.user_id)) : undefined;
  if (!u) { audit("login_failed", req, undefined, { reason: "not_linked" }); return fail(401, DENIED); }
  // Google replaces the password only. Two-step sign-in is still asked for.
  if (u.totp_enabled) {
    const o = mfaRequired(req, u.id, false);
    return o.kind === "MFA_REQUIRED" ? setPendingCookie(json({ ok: true, stage: "mfa" }), o.token, o.maxAge) : fail(500, "Something went wrong.");
  }
  audit("login", req, u.id);
  const s = openSession(req, u.id);
  return setDeviceCookie(setSessionCookie(json({ ok: true, stage: "full", user: { email: u.email, name: u.name, totpEnabled: false } }), s.token, s.maxAge), u);
}

const ACTIONS: Record<string, (r: NextRequest) => Promise<Response>> = { nonce, list, link, unlink, login };

export async function POST(req: NextRequest, ctx: { params: Promise<{ action: string }> }) {
  if (process.env.OVERBILL_SERVER_AUTH !== "1" || !googleClientId()) return fail(404, "Not found.");
  const { action } = await ctx.params;
  const run = Object.hasOwn(ACTIONS, action) ? ACTIONS[action] : null;
  if (!run) return fail(404, "Not found.");
  try { return await run(req); } catch (err) { console.error("google auth error", err instanceof Error ? err.name : "error"); return fail(500, "Something went wrong."); }
}
