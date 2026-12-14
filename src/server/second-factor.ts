import { hashRecovery } from "./auth";
import { getDb } from "./db";
import type { UserRow } from "./login";
import { open } from "./secrets";
import { verifyTotp } from "./totp";

export type SecondFactor = { kind: "TOTP" } | { kind: "RECOVERY_CODE" } | { kind: "WRONG" };

/** Checks and spends a code. Both kinds work once: the database write is the check, so two requests cannot share one code. */
export function spendSecondFactor(u: UserRow, code: string): SecondFactor {
  const db = getDb();
  if (/^\d{6}$/.test(code)) {
    const secret = u.totp_secret ? open(u.totp_secret, `totp|${u.id}`) : null;
    const step = secret ? verifyTotp(secret, code, u.totp_last_step) : null;
    if (step === null) return { kind: "WRONG" };
    const used = db.prepare("UPDATE users SET totp_last_step = ? WHERE id = ? AND totp_last_step < ?").run(step, u.id, step).changes;
    return Number(used) === 1 ? { kind: "TOTP" } : { kind: "WRONG" };
  }
  const used = db.prepare("DELETE FROM recovery_codes WHERE user_id = ? AND code_hash = ?").run(u.id, hashRecovery(code)).changes;
  return Number(used) === 1 ? { kind: "RECOVERY_CODE" } : { kind: "WRONG" };
}
