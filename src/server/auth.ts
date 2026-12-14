import { randomBytes, randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getDb } from "./db";
import { ipHash } from "./http";
import { keyed } from "./secrets";

const PROD = process.env.NODE_ENV === "production";
/** `__Host-` pins the cookie to this exact host over HTTPS with no Domain attribute. It needs Secure, so it is production-only. */
export const COOKIE = PROD ? "__Host-ob_session" : "ob_session";
export const IDLE_MS = 30 * 60_000;        // signed out after 30 minutes without use
export const ABSOLUTE_MS = 12 * 3_600_000; // and never later than 12 hours after signing in
export const MFA_MS = 5 * 60_000;          // time allowed to enter the second factor
const MFA_ATTEMPTS = 5;

export interface SessionUser { id: string; email: string; name: string; totpEnabled: boolean }
/** "mfa": password accepted, code still owed. "mfa-reset": the same, and the password must then be replaced. "reset": only a new password is accepted. */
export type PendingStage = "mfa" | "mfa-reset" | "reset";
export type Stage = PendingStage | "full";
export interface Session { stage: Stage; user: SessionUser; idHash: string }

export const normaliseEmail = (e: string) => e.trim().normalize("NFKC").toLowerCase();
export const validEmail = (e: string) => e.length <= 254 && /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[^\s@<>()[\]\\,;:"]{2,}$/.test(e);

/** Fixed-window counter. Returns false once `limit` hits in `windowMs` have been used. */
export function hit(key: string, limit: number, windowMs: number): boolean {
  const db = getDb(), now = Date.now();
  const row = db.prepare("SELECT n, reset_at FROM rate WHERE key = ?").get(key) as { n: number; reset_at: number } | undefined;
  if (!row || row.reset_at <= now) { db.prepare("INSERT OR REPLACE INTO rate (key, n, reset_at) VALUES (?, 1, ?)").run(key, now + windowMs); return true; }
  if (row.n >= limit) return false;
  db.prepare("UPDATE rate SET n = n + 1 WHERE key = ?").run(key);
  return true;
}
/** Gives back one hit, for an attempt that was counted before it was known to be good. */
export const refund = (key: string) => { getDb().prepare("UPDATE rate SET n = n - 1 WHERE key = ? AND n > 0").run(key); };
export const clearRate = (key: string) => { getDb().prepare("DELETE FROM rate WHERE key = ?").run(key); };
/** True when `limit` is already used up, without counting this call. */
export function blocked(key: string, limit: number): boolean {
  const row = getDb().prepare("SELECT n, reset_at FROM rate WHERE key = ?").get(key) as { n: number; reset_at: number } | undefined;
  return !!row && row.reset_at > Date.now() && row.n >= limit;
}

export function audit(event: string, req: NextRequest, userId?: string) {
  try { getDb().prepare("INSERT INTO audit (at, event, user_id, ip_hash) VALUES (?, ?, ?, ?)").run(Date.now(), event, userId ?? null, ipHash(req)); } catch { console.error("audit write failed", event); } // never breaks the request, but is not hidden
}

function sweep() {
  const db = getDb(), now = Date.now();
  db.prepare("DELETE FROM sessions WHERE expires_at <= ? OR last_seen <= ?").run(now, now - IDLE_MS);
  db.prepare("DELETE FROM rate WHERE reset_at <= ?").run(now);
  db.prepare("DELETE FROM pending_signups WHERE expires_at <= ?").run(now);
  db.prepare("DELETE FROM throttle WHERE seen_at <= ?").run(now - 86_400_000);
  db.prepare("DELETE FROM pending_emails WHERE expires_at <= ?").run(now);
  db.prepare("DELETE FROM oidc_nonces WHERE expires_at <= ?").run(now);
  db.prepare("DELETE FROM audit WHERE at <= ?").run(now - 90 * 86_400_000);
}

/**
 * A fresh random token (256 bits). Only its keyed hash is stored. A new one is made at every step of signing in, and whatever
 * session the request arrived with is destroyed, so nothing from before the sign-in carries over.
 */
function mint(req: NextRequest, userId: string, stage: Stage) {
  if (randomInt(20) === 0) sweep();
  const prior = req.cookies.get(COOKIE)?.value;
  if (prior) destroySession(keyed("session", prior));
  const token = randomBytes(32).toString("base64url"), idHash = keyed("session", token), now = Date.now();
  const life = stage === "full" ? ABSOLUTE_MS : MFA_MS;
  // Only a full sign-in counts as a recent proof of identity; a half-finished one is worth nothing for sensitive changes.
  getDb().prepare("INSERT INTO sessions (id_hash, user_id, stage, created_at, expires_at, last_seen, ua_hash, recent_auth_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
    .run(idHash, userId, stage, now, now + life, now, keyed("ua", req.headers.get("user-agent") ?? ""), stage === "full" ? now : 0);
  return { token, idHash, maxAge: Math.floor(life / 1000), expiresAt: new Date(now + life) };
}
/** A short-lived session that can only finish signing in. `requireFull` never accepts it. */
export const createPendingSession = (req: NextRequest, userId: string, stage: PendingStage) => mint(req, userId, stage);

declare const verified: unique symbol;
/** A signed-in result. The brand is not exported, so no other module can build one: `openSession` is the only source. */
export type Authenticated = { kind: "AUTHENTICATED"; userId: string; sessionId: string; token: string; maxAge: number; readonly [verified]: true };
/** The only place a full session is made. Call it only once every factor the account asks for has been checked. */
export function openSession(req: NextRequest, userId: string): Authenticated {
  const s = mint(req, userId, "full");
  return { kind: "AUTHENTICATED", userId, sessionId: s.idHash, token: s.token, maxAge: s.maxAge } as Authenticated;
}

export function setSessionCookie(res: NextResponse, token: string, maxAge: number): NextResponse {
  res.cookies.set(COOKIE, token, { httpOnly: true, secure: PROD, sameSite: "strict", path: "/", maxAge, priority: "high" });
  return res;
}
export function clearSessionCookie(res: NextResponse): NextResponse {
  res.cookies.set(COOKIE, "", { httpOnly: true, secure: PROD, sameSite: "strict", path: "/", maxAge: 0 });
  return res;
}

/**
 * Device cookie: proof that this browser signed in to this account before. Failed sign-ins from it are counted on their own, so
 * strangers guessing at the account (or sharing its address) cannot lock the owner out. It never signs anyone in by itself, and
 * a password change makes every old one worthless.
 */
export const DEVICE_COOKIE = PROD ? "__Host-ob_device" : "ob_device";
const DEVICE_S = 180 * 86_400;
type DeviceUser = { id: string; pw_hash: string };
const deviceMac = (id: string, u: DeviceUser) => keyed("device", `${id}|${u.id}|${u.pw_hash}`);
export function setDeviceCookie(res: NextResponse, u: DeviceUser): NextResponse {
  const id = randomBytes(16).toString("base64url");
  res.cookies.set(DEVICE_COOKIE, `${id}.${deviceMac(id, u)}`, { httpOnly: true, secure: PROD, sameSite: "strict", path: "/", maxAge: DEVICE_S });
  return res;
}
/** The device's id when its cookie is genuine for this account, else null. */
export function knownDevice(req: NextRequest, u: DeviceUser): string | null {
  const [id, mac] = (req.cookies.get(DEVICE_COOKIE)?.value ?? "").split(".");
  if (!id || !mac || id.length > 64) return null;
  const a = Buffer.from(mac), b = Buffer.from(deviceMac(id, u));
  return a.length === b.length && timingSafeEqual(a, b) ? id : null;
}

/** The session behind this request's cookie, or null. Expired, idle and mismatched-browser sessions are deleted on sight. */
export function readSession(req: NextRequest): Session | null {
  const token = req.cookies.get(COOKIE)?.value;
  if (!token || token.length > 128) return null;
  const db = getDb(), idHash = keyed("session", token), now = Date.now();
  const row = db.prepare(`SELECT s.stage, s.expires_at, s.last_seen, s.ua_hash, u.id, u.email, u.name, u.totp_enabled
    FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id_hash = ?`).get(idHash) as { stage: Stage; expires_at: number; last_seen: number; ua_hash: string | null; id: string; email: string; name: string; totp_enabled: number } | undefined;
  if (!row) return null;
  const stale = row.expires_at <= now || row.last_seen + IDLE_MS <= now;
  // A stolen cookie replayed from a different browser build is refused (a cheap extra check, not a replacement for HttpOnly).
  const moved = row.ua_hash !== null && row.ua_hash !== keyed("ua", req.headers.get("user-agent") ?? "");
  if (stale || moved) { db.prepare("DELETE FROM sessions WHERE id_hash = ?").run(idHash); return null; }
  if (now - row.last_seen > 60_000) db.prepare("UPDATE sessions SET last_seen = ? WHERE id_hash = ?").run(now, idHash);
  return { stage: row.stage, idHash, user: { id: row.id, email: row.email, name: row.name, totpEnabled: row.totp_enabled === 1 } };
}
export const requireFull = (req: NextRequest): Session | null => { const s = readSession(req); return s && s.stage === "full" ? s : null; };

export function destroySession(idHash: string) { getDb().prepare("DELETE FROM sessions WHERE id_hash = ?").run(idHash); }
export function destroyAllSessions(userId: string, except?: string) {
  getDb().prepare("DELETE FROM sessions WHERE user_id = ? AND id_hash != ?").run(userId, except ?? "");
}
/** Counts a wrong second-factor try on this pending session; the session is destroyed after the fifth. Returns false when it is gone. */
export function noteMfaFailure(idHash: string): boolean {
  const db = getDb();
  db.prepare("UPDATE sessions SET attempts = attempts + 1 WHERE id_hash = ?").run(idHash);
  const r = db.prepare("SELECT attempts FROM sessions WHERE id_hash = ?").get(idHash) as { attempts: number } | undefined;
  if (!r || r.attempts >= MFA_ATTEMPTS) { destroySession(idHash); return false; }
  return true;
}
export const newId = () => randomUUID();
export const hashRecovery = (code: string) => keyed("recovery", code.toLowerCase().replace(/[^a-z0-9]/g, ""));
