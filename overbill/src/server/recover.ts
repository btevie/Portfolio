import { getDb, transaction } from "./db";
import { googleDb } from "./google";
import { clearRate } from "./limits";
import { keyed } from "./secrets";
import { dropTokens, issueToken } from "./tokens";

/** A one-time way back into an account, for whoever runs the server. Ends every session. Returns the reset link, or null. */
export function recoverAccount(email: string, removeSecondFactor: boolean): string | null {
  const db = getDb();
  googleDb();
  const u = db.prepare("SELECT id, email FROM users WHERE email = ?").get(email.trim().normalize("NFKC").toLowerCase());
  if (!u) return null;
  const id = String(u.id);
  return transaction(() => {
    if (removeSecondFactor) {
      db.prepare("UPDATE users SET totp_enabled = 0, totp_secret = NULL, totp_pending = NULL, totp_last_step = 0 WHERE id = ?").run(id);
      for (const table of ["recovery_codes", "passkeys", "identities"]) db.prepare(`DELETE FROM ${table} WHERE user_id = ?`).run(id);
    }
    db.prepare("UPDATE users SET session_version = session_version + 1 WHERE id = ?").run(id);
    db.prepare("DELETE FROM sessions WHERE user_id = ?").run(id);
    dropTokens("reset", id);
    clearRate(`fail:acct:${keyed("identifier", String(u.email))}`);
    const link = `/log-in#reset=${issueToken("reset", 3_600_000, { userId: id })}`;
    return process.env.OVERBILL_PUBLIC_URL ? new URL(link, process.env.OVERBILL_PUBLIC_URL).href : link;
  });
}
