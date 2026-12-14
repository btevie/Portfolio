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
export interface Session { stage: "mfa" | "full"; user: SessionUser; idHash: string }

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
export const clearRate = (key: string) => { getDb().prepare("DELETE FROM rate WHERE key = ?").run(key); };
/** True when `limit` is already used up, without counting this call. */
export function blocked(key: string, limit: number): boolean {
  const row = getDb().prepare("SELECT n, reset_at FROM rate WHERE key = ?").get(key) as { n: number; reset_at: number } | undefined;
  return !!row && row.reset_at > Date.now() && row.n >= limit;
}

export function audit(event: string, req: NextRequest, userId?: string) {
  try { getDb().prepare("INSERT INTO audit (at, event, user_id, ip_hash) VALUES (?, ?, ?, ?)").run(Date.now(), event, userId ?? null, ipHash(req)); } catch { /* logging must never break a request */ }
}

function sweep() {
  const db = getDb(), now = Date.now();
  db.prepare("DELETE FROM sessions WHERE expires_at <= ? OR last_seen <= ?").run(now, now - IDLE_MS);
  db.prepare("DELETE FROM rate WHERE reset_at <= ?").run(now);
  db.prepare("DELETE FROM pending_signups WHERE expires_at <= ?").run(now);
  db.prepare("DELETE FROM audit WHERE at <= ?").run(now - 90 * 86_400_000);
}

/** A fresh random token (256 bits). Only its keyed hash is stored. A new one is made at every sign-in, so a session id never survives a login. */
export function createSession(req: NextRequest, userId: string, stage: "mfa" | "full"): { token: string; maxAge: number } {
  if (randomInt(20) === 0) sweep();
  const token = randomBytes(32).toString("base64url"), now = Date.now();
  const life = stage === "mfa" ? MFA_MS : ABSOLUTE_MS;
  getDb().prepare("INSERT INTO sessions (id_hash, user_id, stage, created_at, expires_at, last_seen, ua_hash) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .run(keyed("session", token), userId, stage, now, now + life, now, keyed("ua", req.headers.get("user-agent") ?? ""));
  return { token, maxAge: Math.floor(life / 1000) };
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
    FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id_hash = ?`).get(idHash) as { stage: "mfa" | "full"; expires_at: number; last_seen: number; ua_hash: string | null; id: string; email: string; name: string; totp_enabled: number } | undefined;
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
