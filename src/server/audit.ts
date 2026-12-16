import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { getDb } from "./db";
import { ipPrefix } from "./http";
import { keyed } from "./secrets";

/** The security log. Rows are never changed, and the database refuses to delete one until it is 90 days old. Never give it a password, token, code or cookie. */
export type AuditEvent =
  | "signup" | "signup_pending" | "signup_duplicate" | "login" | "login_password_ok" | "login_failed" | "login_throttled" | "login_breached_password"
  | "bot_check_failed" | "mfa_failed" | "mfa_throttled" | "recovery_code_used" | "logout" | "logout_all" | "session_revoked" | "session_network_changed"
  | "totp_enabled" | "totp_disabled" | "totp_setup_denied" | "totp_disable_denied"
  | "password_changed" | "password_change_denied" | "password_reset_requested" | "password_reset" | "step_up" | "step_up_failed" | "step_up_required"
  | "identity_linked" | "identity_unlinked" | "identity_link_denied"
  | "setup_code_denied" | "passkey_registered" | "passkey_used" | "passkey_removed" | "passkey_failed";

const FAILED = /(failed|denied|throttled|required|changed_network|revoked)$/;
const ids = new WeakMap<NextRequest, string>();
export const requestId = (req: NextRequest): string => { let id = ids.get(req); if (!id) ids.set(req, (id = randomUUID())); return id; };
export const agentHash = (req: NextRequest) => keyed("ua", req.headers.get("user-agent") ?? "");

const KEEP_MS = 90 * 86_400_000;
/** Removes rows past their 90 days. A minute inside the trigger's own cut-off, which counts in whole seconds. */
export function sweepAudit() {
  getDb().prepare("DELETE FROM security_audit_logs WHERE created_at <= ?").run(Date.now() - KEEP_MS - 60_000);
}

export function audit(event: AuditEvent, req: NextRequest, userId?: string, more: { email?: string; reason?: string } = {}) {
  try {
    getDb().prepare("INSERT INTO security_audit_logs (event_type, user_id, identifier_hash, ip_prefix, user_agent_hash, request_id, outcome, reason_code, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(event, userId ?? null, more.email ? keyed("identifier", more.email) : null, ipPrefix(req), agentHash(req), requestId(req), FAILED.test(event) ? "failure" : "success", more.reason ?? null, Date.now());
  } catch (err) { console.error("audit write failed", err instanceof Error ? err.name : "error"); /* logging must never break a request */ }
}
