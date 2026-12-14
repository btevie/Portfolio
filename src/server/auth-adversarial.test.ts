// @vitest-environment node
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

/** Every attack in the hardening brief, each made against the real route handlers. */
const dir = mkdtempSync(path.join(tmpdir(), "ob-adv-"));
Object.assign(process.env, {
  OVERBILL_DATA_DIR: dir, OVERBILL_SERVER_AUTH: "1", OVERBILL_AUTH_SECRET: "test-only-Kd8#pQ2vRm7Lz4Wn9Xc3Tb6Yh1Jf5Ga",
  OVERBILL_ALLOW_SIGNUP: "1", OVERBILL_MAIL_WEBHOOK: "https://mail.test/send", OVERBILL_PUBLIC_URL: "https://bills.test",
  OVERBILL_BREACH_CHECK: "0", OVERBILL_TRUST_PROXY: "1",
});

const ORIGIN = "https://bills.test";
const mails: { to: string; text: string }[] = [];
type Route = typeof import("@/app/api/auth/[action]/route");
let route: Route;
beforeAll(async () => {
  vi.stubGlobal("fetch", async (url: string, init?: { body?: string | URLSearchParams }) => {
    if (url.startsWith("https://mail.test")) mails.push(JSON.parse(String(init!.body)));
    if (url.includes("siteverify")) return Response.json({ success: (init!.body as URLSearchParams).get("response") === "human" });
    return new Response("ok");
  });
  route = await import("@/app/api/auth/[action]/route");
});
afterEach(() => { vi.useRealTimers(); delete process.env.OVERBILL_TURNSTILE_SECRET; });
afterAll(() => { vi.unstubAllGlobals(); rmSync(dir, { recursive: true, force: true }); });

let nextIp = 1;
/** Each call comes from its own address unless one is given, so one test's failures do not throttle the next. */
const ip = () => `198.51.${Math.floor(nextIp / 250)}.${nextIp++ % 250}`;
type Reply = { status: number; json: Record<string, unknown>; headers: Headers; cookie: string };
async function post(action: string, body: unknown, cookie = "", headers: Record<string, string> = {}): Promise<Reply> {
  const req = new NextRequest(`${ORIGIN}/api/auth/${action}`, { method: "POST", headers: { host: "bills.test", origin: ORIGIN, "content-type": "application/json", "x-overbill-csrf": "1", "user-agent": "vitest", "x-forwarded-for": ip(), ...(cookie ? { cookie } : {}), ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });
  const res = await route.POST(req, { params: Promise.resolve({ action }) });
  const set = /(ob_session|ob_mfa_challenge)=[^;,]+/.exec(res.headers.get("set-cookie") ?? "")?.[0] ?? "";
  return { status: res.status, json: await res.json() as Record<string, unknown>, headers: res.headers, cookie: set };
}
async function stage(cookie: string, headers: Record<string, string> = {}) {
  const res = await route.GET(new NextRequest(`${ORIGIN}/api/auth/session`, { headers: { host: "bills.test", "user-agent": "vitest", "x-forwarded-for": "203.0.113.5", cookie, ...headers } }), { params: Promise.resolve({ action: "session" }) });
  return ((await res.json()) as { stage: string }).stage;
}
const db = async () => (await import("./db")).getDb();
const PW = "correct horse purple stapler", PW2 = "velvet anchor mosaic lantern";
const link = (kind: "confirm" | "reset", to: string) => new RegExp(`#${kind}=([\\w-]+)`).exec(mails.filter((m) => m.to === to).at(-1)!.text)![1];
const HOME = { "x-forwarded-for": "203.0.113.5" };
const signIn = async (email: string, password = PW) => (await post("login", { email, password }, "", HOME)).cookie;
/** An account, made straight in the database so the sign-up limits stay out of the way. */
let made = 0;
async function account(password = PW) {
  const { hashPassword } = await import("./password");
  const n = ++made, email = `user${n}@example.com`, id = `user-${n}`;
  (await db()).prepare("INSERT INTO users (id, email, name, pw_hash, created_at) VALUES (?, ?, ?, ?, ?)").run(id, email, `User ${n}`, await hashPassword(password), Date.now());
  return { email, id };
}
const together = <T>(n: number, run: (i: number) => Promise<T>) => Promise.all(Array.from({ length: n }, (_, i) => run(i)));

describe("single-use tokens", { timeout: 120_000 }, () => {
  it("lets one of ten simultaneous confirmations through, and no replay", async () => {
    await account();
    await post("signup", { name: "New Person", email: "new@example.com", password: PW });
    const token = link("confirm", "new@example.com");
    const all = await together(10, () => post("confirm", { token, password: PW }));
    expect(all.filter((r) => r.status === 200)).toHaveLength(1);
    expect(all.every((r) => [200, 401, 429].includes(r.status))).toBe(true);
    expect([401, 429]).toContain((await post("confirm", { token, password: PW })).status);
  });

  it("lets one of ten simultaneous password resets through, signs devices out, and no replay", async () => {
    const u = await account();
    const before = await signIn(u.email);
    expect((await post("forgot", { email: u.email })).status).toBe(200);
    const token = link("reset", u.email);
    const all = await together(10, (i) => post("forgot-confirm", { token, next: `replacement lantern phrase ${i}` }));
    expect(all.filter((r) => r.status === 200)).toHaveLength(1);
    expect(all.every((r) => [200, 400, 409, 503].includes(r.status))).toBe(true);
    expect(await stage(before)).toBe("none");
    expect((await post("forgot-confirm", { token, next: PW2 })).status).toBe(400);
  });

  it("answers a password-reset request alike for a known and an unknown address", async () => {
    const u = await account();
    const sent = mails.length;
    const a = await post("forgot", { email: u.email }), b = await post("forgot", { email: "nobody@example.com" });
    expect([a.status, a.json]).toEqual([b.status, b.json]);
    expect(mails.length).toBe(sent + 1);
  });

  it("spends a second-factor challenge and a recovery code once, however many ask", async () => {
    const u = await account();
    const { codeAt } = await import("./totp");
    const first = await signIn(u.email);
    const secret = (await post("totp-setup", { password: PW }, first, HOME)).json.secret as string;
    const on = await post("totp-enable", { code: codeAt(secret, Math.floor(Date.now() / 30_000) - 1) }, first, HOME);
    const recovery = on.json.recoveryCodes as string[];
    const pending = await signIn(u.email);
    expect(pending.startsWith("ob_mfa_challenge=")).toBe(true);
    // A half-finished sign-in opens nothing, under either cookie name.
    expect((await post("passkey-list", {}, pending)).status).toBe(401);
    expect((await post("passkey-list", {}, pending.replace("ob_mfa_challenge", "ob_session"))).status).toBe(401);
    const all = await together(10, () => post("login-totp", { code: recovery[0] }, pending));
    expect(all.filter((r) => r.status === 200)).toHaveLength(1);
    expect((await post("login-totp", { code: recovery[0] }, pending)).status).toBe(401);
    const again = await signIn(u.email);
    expect((await post("login-totp", { code: recovery[0] }, again)).status).toBe(401);
    const code = codeAt(secret, Math.floor(Date.now() / 30_000));
    expect((await post("login-totp", { code }, again)).status).toBe(200);
    expect((await post("login-totp", { code }, await signIn(u.email))).status).toBe(401); // the same code again
  });
});

describe("sessions", { timeout: 60_000 }, () => {
  it("refuses forged, expired, old-version and moved cookies", async () => {
    const u = await account();
    expect(await stage(`ob_session=${"A".repeat(43)}`)).toBe("none");
    expect((await post("passkey-list", {}, `ob_session=${"A".repeat(43)}`)).status).toBe(401);
    const stale = await signIn(u.email);
    (await db()).prepare("UPDATE users SET session_version = session_version + 1 WHERE id = ?").run(u.id);
    expect((await post("passkey-list", {}, stale)).status).toBe(401);
    const expired = await signIn(u.email);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 31 * 60_000);
    expect((await post("passkey-list", {}, expired)).status).toBe(401);
    vi.useRealTimers();
    expect(await stage(await signIn(u.email), { "user-agent": "thief" })).toBe("none");
  });

  it("lets a session revoked during a slow password change change nothing", async () => {
    const u = await account();
    const one = await signIn(u.email), two = await signIn(u.email);
    const [changed] = await Promise.all([post("password", { current: PW, next: PW2 }, one, HOME), post("logout-all", {}, two, HOME)]);
    expect(changed.status).toBe(401);
    expect((await post("login", { email: u.email, password: PW })).status).toBe(200);
  });

  it("logs every device out at once", async () => {
    const u = await account();
    const one = await signIn(u.email), two = await signIn(u.email);
    expect((await post("logout-all", {}, one, HOME)).status).toBe(200);
    expect([await stage(one), await stage(two)]).toEqual(["none", "none"]);
  });

  it("asks for proof again after ten minutes, or from another network, before account changes", async () => {
    const u = await account();
    const session = await signIn(u.email);
    const changes: [string, unknown][] = [["password", { current: PW, next: PW2 }], ["totp-setup", { password: PW }], ["totp-disable", { password: PW }], ["passkey-register-options", {}], ["passkey-remove", { id: "x" }]];
    const moved = await signIn(u.email);
    expect((await post("password", { current: PW, next: PW2 }, moved, { "x-forwarded-for": "192.0.2.99" })).json.code).toBe("STEP_UP_REQUIRED");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 11 * 60_000);
    for (const [action, body] of changes) {
      const r = await post(action, body, session, HOME);
      expect([action, r.status, r.json.code]).toEqual([action, 403, "STEP_UP_REQUIRED"]);
    }
    vi.useRealTimers();
    expect((await post("reauth", { password: "not the password" }, session, HOME)).status).toBe(401);
    const proven = await post("reauth", { password: PW }, session, HOME);
    expect(proven.status).toBe(200);
    expect(proven.cookie).not.toBe(session); // a new session id
    expect((await post("totp-setup", { password: PW }, proven.cookie, HOME)).status).toBe(200);
  });

  it("cannot remove another person's passkey", async () => {
    const owner = await account(), other = await account();
    (await db()).prepare("INSERT INTO passkeys (id, user_id, public_key, counter, transports, name, created_at) VALUES ('cred-owner', ?, x'00', 0, '[]', 'Laptop', 1)").run(owner.id);
    const session = await signIn(other.email);
    expect((await post("passkey-list", {}, session, HOME)).json.passkeys).toEqual([]);
    expect((await post("passkey-remove", { id: "cred-owner" }, session, HOME)).status).toBe(404);
    expect((await db()).prepare("SELECT COUNT(*) AS n FROM passkeys").get()).toMatchObject({ n: 1 });
  });
});

describe("hostile input", { timeout: 60_000 }, () => {
  it.each([
    ["signup", { name: "Eve", email: "eve@example.com", password: PW, role: "admin" }],
    ["login", { email: "eve@example.com", password: PW, isAdmin: true }],
    ["login", { email: "eve@example.com", password: PW, tier: "pro", userId: "user-1" }],
    ["login", '{"email":"eve@example.com","password":"x","__proto__":{"isAdmin":true}}'],
    ["login", { email: "eve@example.com", password: "a".repeat(129) }],
  ])("refuses %s with a payload it did not ask for", async (action, body) => {
    expect((await post(action, body)).status).toBe(400);
  });

  it("refuses navigations and look-alike content types", async () => {
    expect((await post("logout", {}, "", { "content-type": "application/jsonp" })).status).toBe(415);
    expect((await post("logout", {}, "", { "sec-fetch-mode": "navigate" })).status).toBe(403);
  });

  it("refuses any origin but the exact one", async () => {
    for (const origin of ["http://bills.test", "https://bills.test.evil.example", "https://bills.test:8443", "null"]) expect((await post("logout", {}, "", { origin })).status).toBe(403);
  });

  it("sends no-store, anti-framing headers and no CORS grant", async () => {
    const h = (await post("logout", {})).headers;
    expect([h.get("cache-control"), h.get("x-frame-options"), h.get("referrer-policy"), h.get("access-control-allow-origin")]).toEqual(["no-store", "DENY", "no-referrer", null]);
  });

  it.each(["//evil.com", "javascript:alert(1)", "https://evil.com", "/%2F%2Fevil.com"])("ignores a redirect target of %s", async (next) => {
    const { proxy } = await import("@/proxy");
    const res = proxy(new NextRequest(`${ORIGIN}/dashboard?next=${encodeURIComponent(next)}&callbackUrl=${next}&redirectTo=${next}`));
    expect(res.headers.get("location")).toBe(`${ORIGIN}/log-in`);
  });
});

describe("guessing", { timeout: 120_000 }, () => {
  it("locks an account after five failures, wherever they come from, and longer the next time", async () => {
    const u = await account();
    const all = await together(12, (i) => post("login", { email: u.email, password: `wrong guess number ${i}` }));
    expect(all.filter((r) => r.status === 401)).toHaveLength(5);
    expect(all.filter((r) => r.status === 429)).toHaveLength(7);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 16 * 60_000);
    for (let i = 0; i < 5; i++) expect((await post("login", { email: u.email, password: "still wrong entirely" })).status).toBe(401);
    vi.setSystemTime(Date.now() + 16 * 60_000); // the second lock lasts thirty minutes
    expect((await post("login", { email: u.email, password: PW })).status).toBe(429);
    vi.setSystemTime(Date.now() + 15 * 60_000);
    expect((await post("login", { email: u.email, password: PW })).status).toBe(200);
  });

  it("locks an address after twenty failures, counting a whole IPv6 /64 as one", async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 22; i++) statuses.push((await post("login", { email: `spray${i}@example.com`, password: "one common guess here" }, "", { "x-forwarded-for": `2001:db8:5:6::${i + 1}` })).status);
    expect(statuses.slice(0, 20).every((s) => s === 401)).toBe(true);
    expect(statuses.slice(20)).toEqual([429, 429]);
  });

  it("asks for a bot check after a failure, for known and unknown addresses alike", async () => {
    process.env.OVERBILL_TURNSTILE_SECRET = "turnstile-test";
    const u = await account();
    for (const email of [u.email, "ghost@example.com"]) {
      expect((await post("login", { email, password: "wrong password entirely" })).status).toBe(401);
      const blocked = await post("login", { email, password: PW });
      expect([blocked.status, blocked.json.code]).toEqual([403, "BOT_CHECK_REQUIRED"]);
    }
    expect((await post("login", { email: u.email, password: PW, challenge: "robot" })).status).toBe(403);
    expect((await post("login", { email: u.email, password: PW, challenge: "human" })).status).toBe(200);
    expect((await post("signup", { name: "Bot", email: "bot@example.com", password: PW })).status).toBe(403);
  });
});

describe("audit log", () => {
  it("records events without secrets and cannot be edited", async () => {
    const d = await db();
    const rows = d.prepare("SELECT * FROM security_audit_logs").all();
    expect(rows.length).toBeGreaterThan(20);
    const text = JSON.stringify(rows);
    for (const secret of [PW, PW2, "@example.com", ...mails.flatMap((m) => /#\w+=([\w-]+)/.exec(m.text)?.[1] ?? [])]) expect(text).not.toContain(secret);
    expect(new Set(rows.map((r) => (r as { event_type: string }).event_type))).toContain("step_up_required");
    expect(() => d.exec("UPDATE security_audit_logs SET outcome = 'success'")).toThrow(/append-only/);
    expect(() => d.exec("DELETE FROM security_audit_logs")).toThrow(/append-only/);
  });
});
