import { createHmac, randomBytes, randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { agentHash, audit, sweepAudit } from "./audit";
import { getDb } from "./db";
import { ipPrefix } from "./http";
import { sweepLimits } from "./limits";
import { sweepInbox } from "./inbox";
import { keyed, open, previousKeyed, previousPurposeKey, purposeKey, seal, sealedWithPrevious } from "./secrets";
import { sweepTokens } from "./tokens";

const PROD = process.env.NODE_ENV === "production";
/** `__Host-` pins a cookie to this exact host over HTTPS with no Domain attribute. It needs Secure, so it is production-only. */
export const COOKIE = PROD ? "__Host-session" : "ob_session";
/** A half-finished sign-in travels in its own cookie, so it can never be taken for a signed-in one. */
export const PENDING_COOKIE = PROD ? "__Host-mfa_challenge" : "ob_mfa_challenge";
export const IDLE_MS = 30 * 60_000;        // signed out after 30 minutes without use
export const ABSOLUTE_MS = 12 * 3_600_000; // and never later than 12 hours after signing in
export const MFA_MS = 5 * 60_000;          // time allowed to enter the second factor
export const STEP_UP_MS = 10 * 60_000;     // how long a proof of identity counts for account changes
const MFA_ATTEMPTS = 5;

export interface SessionUser { id: string; email: string; name: string; totpEnabled: boolean }
/** "mfa": password accepted, code still owed. "mfa-reset": the same, and the password must then be replaced. "reset": only a new password is accepted. */
export type PendingStage = "mfa" | "mfa-reset" | "reset";
export type Stage = PendingStage | "full";
export interface Session { stage: Stage; user: SessionUser; idHash: string; verifiedAt: number }

export const normaliseEmail = (e: string) => e.trim().normalize("NFKC").toLowerCase();
export const validEmail = (e: string) => e.length <= 254 && /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[^\s@<>()[\]\\,;:"]{2,}$/.test(e);

function sweep() {
  const now = Date.now();
  getDb().prepare("DELETE FROM sessions WHERE expires_at <= ? OR last_seen <= ?").run(now, now - IDLE_MS);
  sweepLimits(); sweepTokens(); sweepAudit(); sweepInbox();
  recoveryKey(); // saves the old keys and re-seals the current one after a rotation, even if nobody uses a recovery code
}

const tokenIn = (req: NextRequest, name: string) => { const t = req.cookies.get(name)?.value; return t && t.length <= 128 ? t : null; };

/**
 * A fresh random token (256 bits). Only its keyed hash is stored. A new one is made at every step of signing in, and whatever
 * session the request arrived with is destroyed, so nothing from before the sign-in carries over.
 */
function mint(req: NextRequest, userId: string, stage: Stage) {
  if (randomInt(20) === 0) sweep();
  for (const name of [COOKIE, PENDING_COOKIE]) { const prior = tokenIn(req, name); if (prior) destroySession(keyed("session", prior)); }
  const token = randomBytes(32).toString("base64url"), idHash = keyed("session", token), now = Date.now();
  const life = stage === "full" ? ABSOLUTE_MS : MFA_MS;
  getDb().prepare("INSERT INTO sessions (id_hash, user_id, stage, created_at, expires_at, last_seen, ua_hash, ip_hash, session_version, verified_at) SELECT ?, id, ?, ?, ?, ?, ?, ?, session_version, ? FROM users WHERE id = ?")
    .run(idHash, stage, now, now + life, now, agentHash(req), keyed("ip", ipPrefix(req)), now, userId);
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

const cookie = (maxAge: number) => ({ httpOnly: true, secure: PROD, sameSite: "strict" as const, path: "/", maxAge, priority: "high" as const });
export function setSessionCookie(res: NextResponse, token: string, maxAge: number): NextResponse {
  res.cookies.set(COOKIE, token, cookie(maxAge));
  res.cookies.set(PENDING_COOKIE, "", cookie(0));
  return res;
}
export function setPendingCookie(res: NextResponse, token: string, maxAge: number): NextResponse {
  res.cookies.set(PENDING_COOKIE, token, cookie(maxAge));
  res.cookies.set(COOKIE, "", cookie(0));
  return res;
}
export function clearSessionCookie(res: NextResponse): NextResponse {
  res.cookies.set(COOKIE, "", cookie(0));
  res.cookies.set(PENDING_COOKIE, "", cookie(0));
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
  res.cookies.set(DEVICE_COOKIE, `${id}.${deviceMac(id, u)}`, cookie(DEVICE_S));
  return res;
}
/** The device's id when its cookie is genuine for this account, else null. */
export function knownDevice(req: NextRequest, u: DeviceUser): string | null {
  const [id, mac] = (req.cookies.get(DEVICE_COOKIE)?.value ?? "").split(".");
  if (!id || !mac || id.length > 64) return null;
  const a = Buffer.from(mac), b = Buffer.from(deviceMac(id, u));
  return a.length === b.length && timingSafeEqual(a, b) ? id : null;
}

type SessionRow = { stage: Stage; expires_at: number; last_seen: number; ua_hash: string; ip_hash: string; version: number; current: number; verified_at: number; id: string; email: string; name: string; totp_enabled: number };

/** The session behind one cookie, or null. Expired, idle, revoked and moved-browser sessions are deleted on sight. */
function read(req: NextRequest, name: string): Session | null {
  const token = tokenIn(req, name);
  if (!token) return null;
  const db = getDb(), idHash = keyed("session", token), now = Date.now();
  const row = db.prepare(`SELECT s.stage, s.expires_at, s.last_seen, s.ua_hash, s.ip_hash, s.session_version AS version, u.session_version AS current, s.verified_at, u.id, u.email, u.name, u.totp_enabled
    FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id_hash = ?`).get(idHash) as SessionRow | undefined;
  if (!row) return null;
  const stale = row.expires_at <= now || row.last_seen + IDLE_MS <= now;
  // A stolen cookie replayed from a different browser build is refused (a cheap extra check, not a replacement for HttpOnly).
  const moved = row.ua_hash !== agentHash(req);
  if (stale || moved || row.version !== row.current) {
    destroySession(idHash);
    if (!stale) audit("session_revoked", req, row.id, { reason: moved ? "user_agent_changed" : "version_changed" });
    return null;
  }
  let verifiedAt = row.verified_at;
  // Same browser on another network: the session goes on, but account changes ask for proof of identity again.
  const net = keyed("ip", ipPrefix(req));
  if (row.ip_hash !== net) {
    verifiedAt = 0;
    db.prepare("UPDATE sessions SET ip_hash = ?, verified_at = 0 WHERE id_hash = ?").run(net, idHash);
    audit("session_network_changed", req, row.id);
  }
  if (now - row.last_seen > 60_000) db.prepare("UPDATE sessions SET last_seen = ? WHERE id_hash = ?").run(now, idHash);
  return { stage: row.stage, idHash, verifiedAt, user: { id: row.id, email: row.email, name: row.name, totpEnabled: row.totp_enabled === 1 } };
}
/** A signed-in session, never a half-finished one. */
export const requireFull = (req: NextRequest): Session | null => { const s = read(req, COOKIE); return s && s.stage === "full" ? s : null; };
export const readPending = (req: NextRequest): Session | null => { const s = read(req, PENDING_COOKIE); return s && s.stage !== "full" ? s : null; };

export type RecentAuth = { kind: "OK"; session: Session } | { kind: "UNAUTHENTICATED" } | { kind: "STEP_UP_REQUIRED" };
/** For changes that matter: signed in, and proved it within the last ten minutes. */
export function requireRecentAuth(req: NextRequest): RecentAuth {
  const s = requireFull(req);
  if (!s) return { kind: "UNAUTHENTICATED" };
  if (Date.now() - s.verifiedAt > STEP_UP_MS) { audit("step_up_required", req, s.user.id); return { kind: "STEP_UP_REQUIRED" }; }
  return { kind: "OK", session: s };
}

export function destroySession(idHash: string) { getDb().prepare("DELETE FROM sessions WHERE id_hash = ?").run(idHash); }
/** Spends a half-finished sign-in. Only one of several simultaneous finishes gets true. */
export const consumeSession = (idHash: string): boolean => !!getDb().prepare("DELETE FROM sessions WHERE id_hash = ? RETURNING id_hash").get(idHash);
/** Signs every device out: the version moves on, so no session made before this is accepted again. */
export function revokeAll(userId: string) {
  getDb().prepare("UPDATE users SET session_version = session_version + 1 WHERE id = ?").run(userId);
  getDb().prepare("DELETE FROM sessions WHERE user_id = ?").run(userId);
}
/** Counts a wrong second-factor try on this pending session; the session is destroyed after the fifth. Returns false when it is gone. */
export function noteMfaFailure(idHash: string): boolean {
  const r = getDb().prepare("UPDATE sessions SET attempts = attempts + 1 WHERE id_hash = ? RETURNING attempts").get(idHash) as { attempts: number } | undefined;
  if (!r || r.attempts >= MFA_ATTEMPTS) { destroySession(idHash); return false; }
  return true;
}
export const newId = () => randomUUID();
const plainCode = (code: string) => code.toLowerCase().replace(/[^a-z0-9]/g, "");
/**
 * The key recovery codes are hashed with: random, kept in the database sealed under the master secret. Codes are rarely used, so
 * they cannot wait for their owner to be re-keyed. Sealing this one key again during a rotation carries all of them over.
 */
export function recoveryKey(): string {
  legacyRecoveryKeys();
  return kept("recovery-key", () => randomBytes(32).toString("base64url"));
}
/** The keys that hashed recovery codes before `recoveryKey` existed, saved the first time this runs so those codes outlive a rotation too. */
function legacyRecoveryKeys(): Buffer[] {
  const saved = kept("recovery-legacy-keys", () => [purposeKey("recovery"), previousPurposeKey("recovery")].flatMap((k) => (k ? [k.toString("base64url")] : [])).join(","));
  return saved.split(",").map((k) => Buffer.from(k, "base64url"));
}
/** A value kept in the database sealed under the master secret: made once, and sealed again when that secret is rotated. */
function kept(name: string, make: () => string): string {
  const db = getDb();
  const read = () => (db.prepare("SELECT value FROM auth_meta WHERE key = ?").get(name) as { value: string } | undefined)?.value;
  let sealed = read();
  if (!sealed) {
    db.prepare("INSERT OR IGNORE INTO auth_meta (key, value) VALUES (?, ?)").run(name, seal(make(), name));
    sealed = read()!;
  }
  const value = open(sealed, name);
  if (value === null) throw new Error("A stored key cannot be opened. Put the old secret in OVERBILL_AUTH_SECRET_PREVIOUS.");
  if (sealedWithPrevious(sealed, name)) db.prepare("UPDATE auth_meta SET value = ? WHERE key = ? AND value = ?").run(seal(value, name), name, sealed);
  return value;
}
export const hashRecovery = (code: string) => `v2:${createHmac("sha256", recoveryKey()).update(plainCode(code)).digest("base64url")}`;
/** A recovery code is deleted as it is used, so it works once. Codes from before `recoveryKey` existed are hashed with the master secret, current or retiring. */
export function useRecoveryCode(userId: string, code: string): boolean {
  const plain = plainCode(code), old = previousKeyed("recovery", plain);
  const hashes = [hashRecovery(code), keyed("recovery", plain), ...(old ? [old] : []), ...legacyRecoveryKeys().map((k) => createHmac("sha256", k).update(plain).digest("base64url"))];
  return Number(getDb().prepare(`DELETE FROM recovery_codes WHERE user_id = ? AND code_hash IN (${hashes.map(() => "?").join(", ")})`).run(userId, ...hashes).changes) > 0;
}
