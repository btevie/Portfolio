import { createHash, randomBytes } from "node:crypto";
import { getDb, transaction } from "./db";
import { addItem, allowedName, looksMedical, type AddResult } from "./inbox";
import { keyed, open, seal } from "./secrets";

/**
 * "Connect Gmail": read-only access, used only to find bills. Nothing is read until the person presses Scan, and only messages that
 * carry a bill-like attachment and look like a bill are opened. Messages that look medical are skipped and never stored. The refresh
 * token is sealed at rest; Disconnect revokes it at Google and deletes it here.
 */
export const SCOPE = "https://www.googleapis.com/auth/gmail.readonly";
const AUTH = "https://accounts.google.com/o/oauth2/v2/auth", TOKEN = "https://oauth2.googleapis.com/token", REVOKE = "https://oauth2.googleapis.com/revoke";
const API = "https://gmail.googleapis.com/gmail/v1/users/me";
const STATE_MS = 10 * 60_000, FIRST_DAYS = 90, MAX_MESSAGES = 25, MAX_PAGES = 8, MAX_ATTACH_PER_MESSAGE = 4;

export const gmailConfigured = (): boolean => !!process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID && !!process.env.GOOGLE_CLIENT_SECRET && !!process.env.OVERBILL_PUBLIC_URL;
export const redirectUri = (): string => new URL("/api/gmail/callback", process.env.OVERBILL_PUBLIC_URL).href;

function db() {
  const d = getDb();
  d.exec(`CREATE TABLE IF NOT EXISTS gmail_links (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      refresh_sealed TEXT NOT NULL, email TEXT NOT NULL, connected_at INTEGER NOT NULL, last_scan INTEGER
    );
    CREATE TABLE IF NOT EXISTS gmail_states (
      state_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      browser_hash TEXT NOT NULL, verifier_sealed TEXT NOT NULL, expires_at INTEGER NOT NULL
    );`);
  return d;
}

export type GmailStatus = { configured: boolean; connected: boolean; email?: string; lastScan?: number | null };
export function gmailStatus(userId: string): GmailStatus {
  const row = db().prepare("SELECT email, last_scan FROM gmail_links WHERE user_id = ?").get(userId) as { email: string; last_scan: number | null } | undefined;
  return { configured: gmailConfigured(), connected: !!row, ...(row ? { email: row.email, lastScan: row.last_scan } : {}) };
}

/** The address to send the person to, plus the value for the browser cookie that ties the way back to this browser. */
export function beginConnect(userId: string): { url: string; browser: string } {
  const d = db(), now = Date.now();
  const state = randomBytes(32).toString("base64url"), browser = randomBytes(32).toString("base64url"), verifier = randomBytes(48).toString("base64url");
  d.prepare("DELETE FROM gmail_states WHERE expires_at <= ? OR user_id = ?").run(now, userId);
  d.prepare("INSERT INTO gmail_states (state_hash, user_id, browser_hash, verifier_sealed, expires_at) VALUES (?, ?, ?, ?, ?)")
    .run(keyed("gmail-state", state), userId, keyed("gmail-browser", browser), seal(verifier, `gmail-state:${userId}`), now + STATE_MS);
  const q = new URLSearchParams({
    client_id: process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID!, redirect_uri: redirectUri(), response_type: "code", scope: SCOPE,
    access_type: "offline", prompt: "consent", include_granted_scopes: "false", state,
    code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256",
  });
  return { url: `${AUTH}?${q}`, browser };
}

type TokenReply = { access_token?: string; refresh_token?: string; scope?: string; expires_in?: number; error?: string };
async function tokenCall(params: Record<string, string>): Promise<TokenReply | null> {
  try {
    const r = await fetch(TOKEN, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ client_id: process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID!, client_secret: process.env.GOOGLE_CLIENT_SECRET!, ...params }), signal: AbortSignal.timeout(15_000) });
    if (r.ok) return (await r.json()) as TokenReply;
    // Google says "invalid_grant" when the person revoked access; any other failure (5xx, rate limit) is only temporary.
    const body = (await r.json().catch(() => ({}))) as { error?: string };
    return { error: r.status >= 500 ? "temporary" : String(body.error ?? "temporary") };
  } catch { return null; }
}

/** Finishes the connection. The state must be unused, unexpired, and arrive from the same browser that began it. */
export async function finishConnect(state: string, code: string, browser: string): Promise<{ ok: true; userId: string } | { ok: false; reason: string }> {
  const d = db();
  const row = transaction(() => {
    const r = d.prepare("SELECT user_id, browser_hash, verifier_sealed, expires_at FROM gmail_states WHERE state_hash = ?").get(keyed("gmail-state", state)) as { user_id: string; browser_hash: string; verifier_sealed: string; expires_at: number } | undefined;
    if (r) d.prepare("DELETE FROM gmail_states WHERE state_hash = ?").run(keyed("gmail-state", state)); // single use, even when it then fails
    return r;
  });
  if (!row || row.expires_at <= Date.now()) return { ok: false, reason: "expired" };
  if (!browser || keyed("gmail-browser", browser) !== row.browser_hash) return { ok: false, reason: "browser" };
  const verifier = open(row.verifier_sealed, `gmail-state:${row.user_id}`);
  const t = verifier ? await tokenCall({ grant_type: "authorization_code", code, redirect_uri: redirectUri(), code_verifier: verifier }) : null;
  if (!t?.access_token || !t.refresh_token) return { ok: false, reason: "token" };
  if (!(t.scope ?? "").split(" ").includes(SCOPE)) return { ok: false, reason: "scope" };
  let email = "";
  try { const p = await fetch(`${API}/profile`, { headers: { authorization: `Bearer ${t.access_token}` }, signal: AbortSignal.timeout(15_000) }); if (p.ok) email = String(((await p.json()) as { emailAddress?: string }).emailAddress ?? ""); } catch { /* shown without it */ }
  d.prepare("INSERT INTO gmail_links (user_id, refresh_sealed, email, connected_at, last_scan) VALUES (?, ?, ?, ?, NULL) ON CONFLICT(user_id) DO UPDATE SET refresh_sealed = excluded.refresh_sealed, email = excluded.email, connected_at = excluded.connected_at, last_scan = NULL")
    .run(row.user_id, seal(t.refresh_token, `gmail-refresh:${row.user_id}`), email.slice(0, 200), Date.now());
  return { ok: true, userId: row.user_id };
}

export async function disconnect(userId: string): Promise<void> {
  const d = db();
  const row = d.prepare("SELECT refresh_sealed FROM gmail_links WHERE user_id = ?").get(userId) as { refresh_sealed: string } | undefined;
  d.prepare("DELETE FROM gmail_links WHERE user_id = ?").run(userId);
  const token = row ? open(row.refresh_sealed, `gmail-refresh:${userId}`) : null;
  if (token) { try { await fetch(REVOKE, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ token }), signal: AbortSignal.timeout(10_000) }); } catch { /* the local copy is already gone */ } }
}

export type ScanResult = { ok: true; looked: number; added: number; skippedMedical: number; duplicates: number; full: boolean } | { ok: false; reason: "not_connected" | "expired" | "unavailable" };

type Part = { filename?: string; mimeType?: string; body?: { attachmentId?: string; size?: number; data?: string }; parts?: Part[] };
const flatten = (p: Part | undefined, out: Part[] = []): Part[] => { if (!p) return out; if (p.filename && p.body?.attachmentId) out.push(p); (p.parts ?? []).forEach((c) => flatten(c, out)); return out; };
const header = (m: { payload?: { headers?: { name: string; value: string }[] } }, name: string) => m.payload?.headers?.find((h) => h.name.toLowerCase() === name)?.value ?? "";

/** Messages with a bill-like attachment and bill-like words, newest first. Sent mail and drafts are never looked at. */
export const billQuery = (afterEpoch: number | null): string =>
  `has:attachment (filename:pdf OR filename:png OR filename:jpg OR filename:jpeg) (invoice OR factuur OR rekening OR bill OR receipt OR statement OR nota OR "amount due" OR "te betalen") -in:sent -in:drafts -in:spam -in:trash ${afterEpoch ? `after:${afterEpoch}` : `newer_than:${FIRST_DAYS}d`}`;

export async function scan(userId: string): Promise<ScanResult> {
  const d = db();
  const link = d.prepare("SELECT refresh_sealed, last_scan FROM gmail_links WHERE user_id = ?").get(userId) as { refresh_sealed: string; last_scan: number | null } | undefined;
  if (!link) return { ok: false, reason: "not_connected" };
  const refresh = open(link.refresh_sealed, `gmail-refresh:${userId}`);
  const t = refresh ? await tokenCall({ grant_type: "refresh_token", refresh_token: refresh }) : null;
  if (!t?.access_token) return { ok: false, reason: t?.error === "invalid_grant" || t?.error === "unauthorized_client" ? "expired" : "unavailable" };
  const auth = { authorization: `Bearer ${t.access_token}` };
  const get = async <T,>(path: string): Promise<T | null> => { try { const r = await fetch(`${API}${path}`, { headers: auth, signal: AbortSignal.timeout(20_000) }); return r.ok ? ((await r.json()) as T) : null; } catch { return null; } };

  const started = Date.now();
  const q = billQuery(link.last_scan ? Math.floor(link.last_scan / 1000) - 3600 : null);
  const out = { ok: true as const, looked: 0, added: 0, skippedMedical: 0, duplicates: 0, full: false };
  // Anything we could not read this time (a failed fetch, a page we did not reach) keeps the old scan date, so the next scan tries again.
  let complete = true, pageToken = "";
  for (let page = 0; page < MAX_PAGES && !out.full; page++) {
    const list = await get<{ messages?: { id: string }[]; nextPageToken?: string }>(`/messages?${new URLSearchParams({ q, maxResults: String(MAX_MESSAGES), ...(pageToken ? { pageToken } : {}) })}`);
    if (!list) { if (page === 0) return { ok: false, reason: "unavailable" }; complete = false; break; }
    for (const { id } of list.messages ?? []) {
      const msg = await get<{ payload?: Part & { headers?: { name: string; value: string }[] } }>(`/messages/${encodeURIComponent(id)}?format=full`);
      if (!msg) { complete = false; continue; }
      out.looked++;
      const sender = header(msg, "from"), subject = header(msg, "subject");
      const parts = flatten(msg.payload).filter((p) => allowedName(p.filename ?? "") && (p.body?.size ?? 0) > 1_000 && (p.body?.size ?? 0) < 8 * 1024 * 1024 * 1.4).slice(0, MAX_ATTACH_PER_MESSAGE);
      for (const p of parts) {
        const name = p.filename!;
        let result: AddResult;
        if (looksMedical(sender, subject, name)) {
          result = addItem(userId, { source: "gmail", sender, subject, filename: name, bytes: Buffer.alloc(0), dedupeKey: `${id}|${name}` });
        } else {
          const att = await get<{ data?: string }>(`/messages/${encodeURIComponent(id)}/attachments/${encodeURIComponent(p.body!.attachmentId!)}`);
          if (!att?.data) { complete = false; continue; }
          result = addItem(userId, { source: "gmail", sender, subject, filename: name, bytes: Buffer.from(att.data, "base64url"), dedupeKey: `${id}|${name}` });
        }
        if (result === "added") out.added++; else if (result === "skipped_medical") out.skippedMedical++; else if (result === "duplicate") out.duplicates++; else if (result === "full") { out.full = true; break; }
      }
      if (out.full) break;
    }
    pageToken = list.nextPageToken ?? "";
    if (!pageToken) break;
    if (page === MAX_PAGES - 1) complete = false; // more waiting than one scan reads
  }
  if (complete && !out.full) d.prepare("UPDATE gmail_links SET last_scan = ? WHERE user_id = ?").run(started, userId);
  return out;
}
