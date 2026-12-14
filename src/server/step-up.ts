import { randomBytes } from "node:crypto";
import { NextRequest } from "next/server";
import { readSession, type Session } from "./auth";
import { getDb } from "./db";
import { keyed } from "./secrets";

/** How long a password (and second factor) check counts as "just now" for sensitive changes. */
export const STEP_UP_MS = 10 * 60_000;

export type StepUp = { kind: "OK"; session: Session } | { kind: "UNAUTHENTICATED" } | { kind: "STALE" };

/**
 * The gate for sensitive actions. Call it again after any `await`, immediately before writing: a session signed out or a
 * password changed while a slow check ran must not still get its change through.
 */
export function requireRecentAuth(req: NextRequest, now = Date.now()): StepUp {
  const session = readSession(req);
  if (!session || session.stage !== "full") return { kind: "UNAUTHENTICATED" };
  const row = getDb().prepare("SELECT recent_auth_at FROM sessions WHERE id_hash = ?").get(session.idHash) as { recent_auth_at: number } | undefined;
  if (!row || row.recent_auth_at + STEP_UP_MS <= now) return { kind: "STALE" };
  return { kind: "OK", session };
}

/**
 * Gives a signed-in session a new token, after it has gained something (a fresh proof, two-factor, a new email). The old token
 * stops working. The absolute lifetime is not extended. Returns null if the session is already gone.
 */
export function rotateSession(idHash: string, provedNow: boolean): { token: string; maxAge: number } | null {
  const db = getDb(), now = Date.now(), token = randomBytes(32).toString("base64url"), next = keyed("session", token);
  const changed = db.prepare("UPDATE sessions SET id_hash = ?, last_seen = ?, recent_auth_at = CASE WHEN ? THEN ? ELSE recent_auth_at END WHERE id_hash = ? AND stage = 'full'")
    .run(next, now, provedNow ? 1 : 0, now, idHash).changes;
  if (Number(changed) !== 1) return null;
  const row = db.prepare("SELECT expires_at FROM sessions WHERE id_hash = ?").get(next) as { expires_at: number };
  return { token, maxAge: Math.max(0, Math.floor((row.expires_at - now) / 1000)) };
}
