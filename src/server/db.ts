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
      ua_hash TEXT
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
  `);
  db = d;
  return d;
}
