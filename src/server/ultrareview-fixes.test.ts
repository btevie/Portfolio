// @vitest-environment node
/** Regression tests for the findings of the December 2026 cloud review of the login server. */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const OLD = "test-only-Kd8#pQ2vRm7Lz4Wn9Xc3Tb6Yh1Jf5Ga", NEW = "test-only-Zt5$hB9nWq3Fx7Rk2Md8Vc4Ls6Pj1Ye";
const dir = mkdtempSync(path.join(tmpdir(), "ob-ultra-"));
Object.assign(process.env, { OVERBILL_DATA_DIR: dir, OVERBILL_SERVER_AUTH: "1", OVERBILL_AUTH_SECRET: OLD, OVERBILL_BREACH_CHECK: "0" });
for (const k of ["OVERBILL_AUTH_SECRET_PREVIOUS", "OVERBILL_TRUST_PROXY", "OVERBILL_TURNSTILE_SECRET", "OVERBILL_PUBLIC_URL", "OVERBILL_ALLOW_SIGNUP"]) delete process.env[k];

let busy = false;
vi.mock("./password", async (original) => {
  const real = await original<typeof import("./password")>();
  const guard = <A extends unknown[], R>(f: (...a: A) => Promise<R>) => async (...a: A) => { if (busy) throw new real.Busy(); return f(...a); };
  return { ...real, checkPassword: guard(real.checkPassword), verifyPassword: guard(real.verifyPassword) };
});

type Route = typeof import("@/app/api/auth/[action]/route");
let route: Route, db: typeof import("./db"), auth: typeof import("./auth"), limits: typeof import("./limits"), secrets: typeof import("./secrets"), tokens: typeof import("./tokens");
const load = async () => {
  [route, db, auth, limits, secrets, tokens] = await Promise.all([import("@/app/api/auth/[action]/route"), import("./db"), import("./auth"), import("./limits"), import("./secrets"), import("./tokens")]);
};

const H = { host: "localhost:3000", origin: "http://localhost:3000", "content-type": "application/json", "x-overbill-csrf": "1", "user-agent": "vitest" };
async function post(action: string, body: unknown, cookie = "") {
  const res = await route.POST(new NextRequest(`http://localhost:3000/api/auth/${action}`, { method: "POST", headers: { ...H, ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) }), { params: Promise.resolve({ action }) });
  const set = res.headers.get("set-cookie") ?? "";
  return { status: res.status, json: await res.json() as Record<string, unknown>, session: /ob_session=[^;,]+/.exec(set)?.[0] ?? "", device: /ob_device=[^;,]+/.exec(set)?.[0] ?? "" };
}
const EMAIL = "ada@example.com", PW = "correct horse purple stapler", PW2 = "velvet anchor mosaic lantern";
/** The password the account has right now: the emailed-reset test changes it, and later tests follow it instead of assuming it ran. */
let current = PW;
let device = "", userId = "";
const acct = () => `fail:acct:${secrets.keyed("identifier", EMAIL)}`;
const count = (key: string) => limits.failures(key);
const codes = () => (db.getDb().prepare("SELECT COUNT(*) AS n FROM recovery_codes").get() as { n: number }).n;

beforeAll(async () => {
  await load();
  const r = await post("signup", { name: "Ada Lovelace", email: EMAIL, password: PW });
  expect(r.status).toBe(200);
  device = r.device;
  userId = String(db.getDb().prepare("SELECT id FROM users").get()!.id);
}, 60_000);
beforeEach(() => { busy = false; db.getDb().exec("DELETE FROM rate_events; DELETE FROM lockouts;"); });
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("review fixes", { timeout: 60_000 }, () => {
  it("lets a known browser sign in while the server-wide limit is used up", async () => {
    for (let i = 0; i < 600; i++) limits.hit("global:login", 600, 60_000);
    expect((await post("login", { email: EMAIL, password: PW })).status).toBe(429);
    expect((await post("login", { email: EMAIL, password: PW }, device)).status).toBe(200);
  });

  it("does not count requests that are already refused against the server-wide limit", async () => {
    for (let i = 0; i < 5; i++) limits.hit(acct(), 5, 900_000);
    for (let i = 0; i < 30; i++) expect((await post("login", { email: EMAIL, password: PW })).status).toBe(429);
    expect(count("global:login")).toBe(0);
  });

  it("caps the audit rows that refused sign-ins can write", async () => {
    const rows = () => Number(db.getDb().prepare("SELECT COUNT(*) AS n FROM security_audit_logs WHERE event_type = 'login_throttled'").get()!.n);
    for (let i = 0; i < 5; i++) limits.hit(acct(), 5, 900_000);
    const before = rows();
    for (let i = 0; i < 260; i++) await post("login", { email: EMAIL, password: PW });
    expect(rows() - before).toBe(200);
  });

  it("prunes audit rows after 90 days and no sooner", async () => {
    const d = db.getDb(), day = 86_400_000;
    const add = (id: string, age: number) => d.prepare("INSERT INTO security_audit_logs (event_type, ip_prefix, user_agent_hash, request_id, outcome, created_at) VALUES ('login', 'direct', 'x', ?, 'success', ?)").run(id, Date.now() - age);
    add("old", 91 * day); add("young", 89 * day);
    expect(() => d.exec("DELETE FROM security_audit_logs WHERE request_id = 'young'")).toThrow(/append-only/);
    (await import("./audit")).sweepAudit();
    expect(d.prepare("SELECT request_id FROM security_audit_logs WHERE request_id IN ('old', 'young')").all().map((r) => r.request_id)).toEqual(["young"]);
  });

  it("does not count a sign-in refused because the server is busy as a wrong password", async () => {
    busy = true;
    for (let i = 0; i < 8; i++) expect((await post("login", { email: EMAIL, password: PW })).status).toBe(503);
    expect([count(acct()), count("fail:anon")]).toEqual([0, 0]);
    busy = false;
    expect((await post("login", { email: EMAIL, password: PW })).status).toBe(200);
  });

  it("does not count a password confirmation refused because the server is busy", async () => {
    const { session } = await post("login", { email: EMAIL, password: PW });
    busy = true;
    for (let i = 0; i < 8; i++) expect((await post("reauth", { password: PW }, session)).status).toBe(503);
    expect(count(`sensitive:${userId}`)).toBe(0);
  });

  it("does not count an email confirmation refused because the server is busy", async () => {
    const token = tokens.issueToken("confirm", 60_000, { payload: JSON.stringify({ email: "x@example.com", name: "X", hash: "unused" }) });
    busy = true;
    for (let i = 0; i < 8; i++) expect((await post("confirm", { token, password: PW })).status).toBe(503);
    expect(count(`confirm:${secrets.keyed("confirm", token)}`)).toBe(0);
  });

  it("does not spend a recovery code when the password is wrong", async () => {
    const d = db.getDb();
    const { session } = await post("login", { email: EMAIL, password: PW });
    d.prepare("UPDATE users SET totp_secret = ?, totp_enabled = 1 WHERE id = ?").run(secrets.seal("JBSWY3DPEHPK3PXP", `totp|${userId}`), userId);
    d.prepare("INSERT INTO recovery_codes (user_id, code_hash) VALUES (?, ?)").run(userId, auth.hashRecovery("abcde-fghij"));
    expect((await post("reauth", { password: "a mistyped password", code: "abcde-fghij" }, session)).status).toBe(401);
    expect(codes()).toBe(1);
    expect((await post("reauth", { password: PW, code: "abcde-fghij" }, session)).status).toBe(200);
    expect(codes()).toBe(0);
    d.prepare("UPDATE users SET totp_secret = NULL, totp_enabled = 0, totp_last_step = 0 WHERE id = ?").run(userId);
  });

  it("does not spend an authenticator code when the password is wrong", async () => {
    const { codeAt } = await import("./totp");
    const d = db.getDb(), secret = "JBSWY3DPEHPK3PXP";
    const { session } = await post("login", { email: EMAIL, password: PW });
    d.prepare("UPDATE users SET totp_secret = ?, totp_enabled = 1, totp_last_step = 0 WHERE id = ?").run(secrets.seal(secret, `totp|${userId}`), userId);
    const code = codeAt(secret, Math.floor(Date.now() / 30_000));
    expect((await post("reauth", { password: "a mistyped password", code }, session)).status).toBe(401);
    expect(d.prepare("SELECT totp_last_step AS s FROM users").get()!.s).toBe(0);
    d.prepare("UPDATE users SET totp_secret = NULL, totp_enabled = 0, totp_last_step = 0 WHERE id = ?").run(userId);
  });

  it("lifts the account's lockout when the operator recovers the account", async () => {
    for (let i = 0; i < 5; i++) limits.hit(acct(), 5, 900_000);
    limits.strike(acct(), 5, 900_000);
    expect((await import("./recover")).recoverAccount(EMAIL, false)).toContain("#reset=");
    expect(limits.blocked(acct(), 5)).toBe(false);
  });

  it("lifts the account's lockout when the password is reset by emailed link", async () => {
    for (let i = 0; i < 5; i++) limits.hit(acct(), 5, 900_000);
    limits.strike(acct(), 5, 900_000);
    expect((await post("login", { email: EMAIL, password: PW })).status).toBe(429);
    const token = tokens.issueToken("reset", 60_000, { userId });
    expect((await post("forgot-confirm", { token, next: PW2 })).status).toBe(200);
    expect((await post("login", { email: EMAIL, password: PW2 })).status).toBe(200); current = PW2;
  });

  describe("when strangers have used up a shared limit", () => {
    const fill = (key: string, max: number) => { for (let i = 0; i < max; i++) limits.hit(key, max, 900_000); };
    const turnstile = () => {
      process.env.OVERBILL_TURNSTILE_SECRET = "turnstile-test";
      vi.stubGlobal("fetch", async (_url: string, init: { body: URLSearchParams }) => Response.json({ success: init.body.get("response") === "human" }));
    };
    afterEach(() => { delete process.env.OVERBILL_TURNSTILE_SECRET; vi.unstubAllGlobals(); });

    it.each([["global:login", 600], ["fail:anon", 300]])("lets a person who passes the bot check in (%s)", async (key, max) => {
      turnstile();
      fill(key, max);
      const asked = await post("login", { email: EMAIL, password: current });
      expect([asked.status, asked.json.code]).toEqual([403, "BOT_CHECK_REQUIRED"]);
      expect((await post("login", { email: EMAIL, password: current, challenge: "robot" })).status).toBe(403);
      expect((await post("login", { email: EMAIL, password: current, challenge: "human" })).status).toBe(200);
    });

    it("still holds that person to the account's own limit", async () => {
      turnstile();
      fill("global:login", 600); fill(acct(), 5);
      expect((await post("login", { email: EMAIL, password: current, challenge: "human" })).status).toBe(429);
    });

    it("caps the people let through", async () => {
      turnstile();
      fill("global:login", 600); fill("global:login:human", 300);
      expect((await post("login", { email: EMAIL, password: current, challenge: "human" })).status).toBe(429);
    });

    it.each([["global:login", 600], ["fail:anon", 300]])("still refuses when there is no bot check to pass (%s)", async (key, max) => {
      fill(key, max);
      expect((await post("login", { email: EMAIL, password: current })).status).toBe(429);
    });
  });

  it("keeps recovery codes from before the separate key working after a rotation", async () => {
    const d = db.getDb();
    d.exec("DELETE FROM auth_meta");
    d.prepare("INSERT INTO recovery_codes (user_id, code_hash) VALUES (?, ?)").run(userId, secrets.keyed("recovery", "uvwxyzabcd"));
    d.close();
    vi.resetModules();
    Object.assign(process.env, { OVERBILL_AUTH_SECRET: NEW, OVERBILL_AUTH_SECRET_PREVIOUS: OLD });
    await load();
    await post("logout", {});
    db.getDb().close();
    vi.resetModules();
    delete process.env.OVERBILL_AUTH_SECRET_PREVIOUS;
    await load();
    expect(auth.useRecoveryCode(userId, "uvwxy-zabcd")).toBe(true);
    // Back to the first secret for the test below.
    db.getDb().exec("DELETE FROM auth_meta");
    db.getDb().close();
    vi.resetModules();
    process.env.OVERBILL_AUTH_SECRET = OLD;
    await load();
  });

  it("keeps unused recovery codes working after a secret rotation is finished", async () => {
    db.getDb().prepare("INSERT INTO recovery_codes (user_id, code_hash) VALUES (?, ?)").run(userId, auth.hashRecovery("klmno-pqrst"));
    db.getDb().close();
    // Restart with both secrets set. One ordinary request is all that happens before the old one is removed.
    vi.resetModules();
    Object.assign(process.env, { OVERBILL_AUTH_SECRET: NEW, OVERBILL_AUTH_SECRET_PREVIOUS: OLD });
    await load();
    await post("logout", {});
    db.getDb().close();
    vi.resetModules();
    delete process.env.OVERBILL_AUTH_SECRET_PREVIOUS;
    await load();
    expect(auth.useRecoveryCode(userId, "klmno-pqrst")).toBe(true);
  });
});
