// @vitest-environment node
import { chmodSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";

const dir = mkdtempSync(path.join(tmpdir(), "ob-ledger-"));
process.env.OVERBILL_DATA_DIR = dir;
const OLD = "Vq7-retiring-secret-9fKm2xLpT4wZ8cRd", NEW = "Hs3-replacement-secret-Yb6nQe1uJg5aXo";
process.env.OVERBILL_AUTH_SECRET = OLD;
delete process.env.OVERBILL_AUTH_SECRET_PREVIOUS;
afterAll(() => { delete process.env.OVERBILL_AUTH_SECRET_PREVIOUS; rmSync(dir, { recursive: true, force: true }); });

describe("database invariants", () => {
  it("refuses impossible rows and rolls a failed transaction back whole", async () => {
    const { getDb, transaction } = await import("./db");
    const db = getDb();
    db.prepare("INSERT INTO users (id, email, name, pw_hash, created_at) VALUES ('u', 'u@example.com', 'U', 'x', 1)").run();
    expect(() => db.prepare("UPDATE users SET totp_enabled = 1 WHERE id = 'u'").run()).toThrow(/invariant/);
    expect(() => db.prepare("INSERT INTO lockouts (key, strikes, until) VALUES ('k', -1, 1)").run()).toThrow(/invariant/);
    expect(() => transaction(() => {
      db.prepare("UPDATE users SET name = 'changed' WHERE id = 'u'").run();
      db.prepare("UPDATE users SET totp_enabled = 2 WHERE id = 'u'").run();
    })).toThrow(/invariant/);
    expect(db.prepare("SELECT name FROM users WHERE id = 'u'").get()).toMatchObject({ name: "U" });
  });
  it("tightens permissions on an existing auth database", async () => {
    const { getDb } = await import("./db");
    getDb().close();
    const file = path.join(dir, "overbill-auth.sqlite");
    chmodSync(file, 0o644);
    vi.resetModules();
    const reopened = await import("./db");
    reopened.getDb();
    expect(statSync(file).mode & 0o777).toBe(0o600);
    reopened.getDb().close();
  });
});

describe("secret rotation", () => {
  it("keeps passwords, 2FA seeds and recovery codes working until the old secret is removed", async () => {
    const load = async () => { vi.resetModules(); return { s: await import("./secrets"), p: await import("./password"), a: await import("./auth"), db: await import("./db") }; };
    const before = await load();
    const hash = await before.p.hashPassword("correct horse purple stapler"), sealed = before.s.seal("SEED", "totp|u");
    before.db.getDb().prepare("INSERT OR IGNORE INTO users (id, email, name, pw_hash, created_at) VALUES ('r', 'r@example.com', 'R', 'x', 1)").run();
    before.db.getDb().prepare("INSERT INTO recovery_codes (user_id, code_hash) VALUES ('r', ?)").run(before.a.hashRecovery("abcde-fghij"));

    process.env.OVERBILL_AUTH_SECRET = NEW;
    process.env.OVERBILL_AUTH_SECRET_PREVIOUS = OLD;
    const during = await load();
    expect(await during.p.checkPassword("correct horse purple stapler", hash)).toBe("previous");
    expect(await during.p.checkPassword("wrong horse purple stapler", hash)).toBeNull();
    expect(during.s.open(sealed, "totp|u")).toBe("SEED");
    expect(during.s.sealedWithPrevious(sealed, "totp|u")).toBe(true);
    expect(during.a.useRecoveryCode("r", "ABCDE-FGHIJ")).toBe(true);
    expect(during.a.useRecoveryCode("r", "abcde-fghij")).toBe(false);

    delete process.env.OVERBILL_AUTH_SECRET_PREVIOUS;
    const after = await load();
    expect(await after.p.checkPassword("correct horse purple stapler", hash)).toBeNull();
    expect(after.s.open(sealed, "totp|u")).toBeNull();
  }, 60_000);
});
