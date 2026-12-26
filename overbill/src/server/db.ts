import { chmodSync, mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

/**
 * The login database: a single SQLite file in a private folder (mode 0700, file 0600). It holds accounts and sessions only;
 * invoices never reach the server. Session and link tokens are stored as keyed hashes, so a copy of this file cannot be used to sign in.
 */
export const DATA_DIR = process.env.OVERBILL_DATA_DIR ?? path.join(process.cwd(), ".data");

let db: DatabaseSync | null = null;
export function getDb(): DatabaseSync {
  if (db) return db;
  mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  try { chmodSync(DATA_DIR, 0o700); } catch { /* not ours to change */ }
  const file = path.join(DATA_DIR, "overbill-auth.sqlite");
  const d = new DatabaseSync(file);
  // Existing installations may have been created with broader defaults. Tighten
  // the file every time the auth database is opened, not just on first creation.
  try { chmodSync(file, 0o600); } catch { /* filesystems without POSIX modes cannot enforce this */ }
  d.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA secure_delete = ON; PRAGMA busy_timeout = 3000;");
  // Sessions and unconfirmed sign-ups are disposable: an older layout is rebuilt, and everyone signs in again. Accounts are kept.
  const columns = (table: string) => (d.prepare(`SELECT name FROM pragma_table_info('${table}')`).all() as { name: string }[]).map((c) => c.name);
  if (columns("sessions").length && !columns("sessions").includes("session_version")) d.exec("DROP TABLE sessions");
  d.exec(`
    DROP TABLE IF EXISTS pending_signups;
    DROP TABLE IF EXISTS rate;
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      pw_hash TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      totp_secret TEXT,
      totp_pending TEXT,
      totp_enabled INTEGER NOT NULL DEFAULT 0,
      totp_last_step INTEGER NOT NULL DEFAULT 0,
      session_version INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE IF NOT EXISTS sessions (
      id_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      stage TEXT NOT NULL CHECK (stage IN ('mfa','mfa-reset','reset','full')),
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      last_seen INTEGER NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      ua_hash TEXT NOT NULL,
      ip_hash TEXT NOT NULL,
      session_version INTEGER NOT NULL,
      verified_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);
    CREATE TABLE IF NOT EXISTS recovery_codes (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      code_hash TEXT NOT NULL,
      PRIMARY KEY (user_id, code_hash)
    );
    CREATE TABLE IF NOT EXISTS auth_tokens (
      token_hash TEXT PRIMARY KEY,
      purpose TEXT NOT NULL,
      user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
      payload TEXT,
      expires_at INTEGER NOT NULL,
      used_at INTEGER
    );
    CREATE TABLE IF NOT EXISTS passkeys (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      public_key BLOB NOT NULL,
      counter INTEGER NOT NULL,
      transports TEXT NOT NULL,
      name TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS auth_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS rate_events (key TEXT NOT NULL, at INTEGER NOT NULL, expires_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS rate_events_key ON rate_events(key, expires_at);
    CREATE TABLE IF NOT EXISTS lockouts (key TEXT PRIMARY KEY, strikes INTEGER NOT NULL, until INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS security_audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_type TEXT NOT NULL,
      user_id TEXT,
      identifier_hash TEXT,
      ip_prefix TEXT NOT NULL,
      user_agent_hash TEXT NOT NULL,
      request_id TEXT NOT NULL,
      outcome TEXT NOT NULL CHECK (outcome IN ('success','failure')),
      reason_code TEXT,
      created_at INTEGER NOT NULL
    );
    CREATE TRIGGER IF NOT EXISTS audit_no_update BEFORE UPDATE ON security_audit_logs BEGIN SELECT RAISE(ABORT, 'security_audit_logs is append-only'); END;
    DROP TRIGGER IF EXISTS audit_no_delete;
    CREATE TRIGGER IF NOT EXISTS audit_no_early_delete BEFORE DELETE ON security_audit_logs WHEN OLD.created_at > (CAST(strftime('%s', 'now') AS INTEGER) - 7776000) * 1000 BEGIN SELECT RAISE(ABORT, 'security_audit_logs is append-only'); END;
    CREATE INDEX IF NOT EXISTS audit_created ON security_audit_logs(created_at);
  `);
  if (!columns("users").includes("session_version")) d.exec("ALTER TABLE users ADD COLUMN session_version INTEGER NOT NULL DEFAULT 1");
  // Rows that must never exist, whatever the code above them does.
  const invariant = (name: string, table: string, bad: string) => ["INSERT", "UPDATE"].map((op) =>
    `CREATE TRIGGER IF NOT EXISTS ${name}_${op.toLowerCase()} BEFORE ${op} ON ${table} WHEN ${bad} BEGIN SELECT RAISE(ABORT, 'invariant: ${name}'); END;`).join("");
  d.exec(invariant("totp_state", "users", "NEW.totp_enabled NOT IN (0, 1) OR (NEW.totp_enabled = 1 AND NEW.totp_secret IS NULL)")
    + invariant("lockout_count", "lockouts", "NEW.strikes < 0"));
  // Whatever code changes a password, every session made before it ends.
  d.exec("CREATE TRIGGER IF NOT EXISTS password_ends_sessions AFTER UPDATE OF pw_hash ON users WHEN OLD.pw_hash <> NEW.pw_hash BEGIN DELETE FROM sessions WHERE user_id = NEW.id; END");
  db = d;
  return d;
}

/** All of the writes, or none. The function must not await: the one connection is shared by every request. */
export function transaction<T>(run: () => T): T {
  const d = getDb();
  d.exec("BEGIN IMMEDIATE");
  try { const out = run(); d.exec("COMMIT"); return out; } catch (err) { d.exec("ROLLBACK"); throw err; }
}
