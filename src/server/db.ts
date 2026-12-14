import { chmodSync, existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

/**
 * The login database: a single SQLite file in a private folder (mode 0700, file 0600). It holds accounts and sessions only;
 * invoices never reach the server. Session tokens are stored as hashes, so a copy of this file cannot be used to sign in.
 */
export const DATA_DIR = process.env.OVERBILL_DATA_DIR ?? path.join(process.cwd(), ".data");

let db: DatabaseSync | null = null;
export function getDb(): DatabaseSync {
  if (db) return db;
  mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  try { chmodSync(DATA_DIR, 0o700); } catch { /* not ours to change */ }
  const file = path.join(DATA_DIR, "overbill-auth.sqlite");
  const fresh = !existsSync(file);
  const d = new DatabaseSync(file);
  if (fresh) try { chmodSync(file, 0o600); } catch { /* ignore */ }
  // An older sessions table refuses the newer stages. Sessions are disposable, so it is rebuilt and everyone signs in again.
  const old = d.prepare("SELECT sql FROM sqlite_master WHERE name = 'sessions'").get() as { sql: string } | undefined;
  if (old && !old.sql.includes("'mfa-reset'")) d.exec("DROP TABLE sessions");
  d.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    PRAGMA secure_delete = ON;
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      pw_hash TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      totp_secret TEXT,
      totp_pending TEXT,
      totp_enabled INTEGER NOT NULL DEFAULT 0,
      totp_last_step INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS sessions (
      id_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      stage TEXT NOT NULL CHECK (stage IN ('mfa','mfa-reset','reset','full')),
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      last_seen INTEGER NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      ua_hash TEXT,
      recent_auth_at INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);
    CREATE TABLE IF NOT EXISTS recovery_codes (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      code_hash TEXT NOT NULL,
      PRIMARY KEY (user_id, code_hash)
    );
    CREATE TABLE IF NOT EXISTS pending_signups (token_hash TEXT PRIMARY KEY, email TEXT NOT NULL, name TEXT NOT NULL, pw_hash TEXT NOT NULL, expires_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS rate (key TEXT PRIMARY KEY, n INTEGER NOT NULL, reset_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS audit (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, event TEXT NOT NULL, user_id TEXT, ip_hash TEXT);
    CREATE TABLE IF NOT EXISTS throttle (key TEXT PRIMARY KEY, n INTEGER NOT NULL, next_at INTEGER NOT NULL, seen_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS pending_emails (user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, token_hash TEXT NOT NULL, email TEXT NOT NULL, expires_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS identities (
      issuer TEXT NOT NULL,
      subject TEXT NOT NULL,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (issuer, subject),
      UNIQUE (user_id, issuer)
    );
    CREATE TABLE IF NOT EXISTS oidc_nonces (nonce_hash TEXT PRIMARY KEY, binding TEXT NOT NULL, expires_at INTEGER NOT NULL);
  `);
  // A database made before step-up: its sessions count as not recently proven.
  if (!d.prepare("SELECT 1 FROM pragma_table_info('sessions') WHERE name = 'recent_auth_at'").get()) d.exec("ALTER TABLE sessions ADD COLUMN recent_auth_at INTEGER NOT NULL DEFAULT 0");
  db = d;
  return d;
}

/** Runs `work` as one all-or-nothing write. `work` must be synchronous: nothing else can then run between its statements. */
export function transaction<T>(work: (db: DatabaseSync) => T): T {
  const d = getDb();
  d.exec("BEGIN IMMEDIATE");
  try { const out = work(d); d.exec("COMMIT"); return out; } catch (err) { d.exec("ROLLBACK"); throw err; }
}
