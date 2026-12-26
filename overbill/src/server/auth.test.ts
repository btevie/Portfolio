// @vitest-environment node
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const dir = mkdtempSync(path.join(tmpdir(), "ob-auth-"));
process.env.OVERBILL_DATA_DIR = dir;
process.env.OVERBILL_SERVER_AUTH = "1";
process.env.OVERBILL_AUTH_SECRET = "test-only-Kd8#pQ2vRm7Lz4Wn9Xc3Tb6Yh1Jf5Ga";
process.env.OVERBILL_BREACH_CHECK = "0";

type Route = typeof import("@/app/api/auth/[action]/route");
let route: Route;
let cookie = "";
beforeAll(async () => { route = await import("@/app/api/auth/[action]/route"); });
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const H = { host: "localhost:3000", origin: "http://localhost:3000", "content-type": "application/json", "x-overbill-csrf": "1", "user-agent": "vitest" };
async function post(action: string, body: unknown, headers: Record<string, string> = {}, useCookie = true) {
  const req = new NextRequest(`http://localhost:3000/api/auth/${action}`, { method: "POST", headers: { ...H, ...(useCookie && cookie ? { cookie } : {}), ...headers }, body: JSON.stringify(body) });
  const res = await route.POST(req, { params: Promise.resolve({ action }) });
  const set = res.headers.get("set-cookie");
  if (set) cookie = set.split(";")[0].endsWith("=") ? "" : set.split(";")[0];
  return { res, json: await res.json() as Record<string, unknown>, set };
}
const get = async () => { const res = await route.GET(new NextRequest("http://localhost:3000/api/auth/session", { headers: { ...H, ...(cookie ? { cookie } : {}) } }), { params: Promise.resolve({ action: "session" }) }); return res.json() as Promise<Record<string, unknown>>; };

const PW = "correct horse purple stapler";
describe("login server", { timeout: 60_000 }, () => {
  it("refuses cross-site, header-less and non-JSON posts", async () => {
    expect((await post("login", {}, { origin: "http://evil.example" })).res.status).toBe(403);
    expect((await post("login", {}, { "x-overbill-csrf": "" })).res.status).toBe(403);
    expect((await post("login", {}, { "sec-fetch-site": "cross-site" })).res.status).toBe(403);
    expect((await post("login", {}, { "content-type": "text/plain" })).res.status).toBe(415);
  });

  it("rejects weak passwords and signs up the owner with a hardened cookie", async () => {
    expect((await post("signup", { name: "Ada Lovelace", email: "ada@example.com", password: "short" })).res.status).toBe(400);
    expect((await post("signup", { name: "Ada Lovelace", email: "ada@example.com", password: "passwordpassword" })).res.status).toBe(400);
    const r = await post("signup", { name: "Ada Lovelace", email: "ada@example.com", password: PW });
    expect(r.res.status).toBe(200);
    expect(r.set).toMatch(/HttpOnly/i); expect(r.set).toMatch(/SameSite=strict/i);
    expect((await get()).stage).toBe("full");
  });

  it("closes sign-up after the owner", async () => {
    expect((await post("signup", { name: "Eve", email: "eve@example.com", password: "another long phrase here" }, {}, false)).res.status).toBe(403);
  });

  it("gives the same answer for a wrong password and an unknown email", async () => {
    const a = await post("login", { email: "ada@example.com", password: "wrong password entirely" }, {}, false);
    const b = await post("login", { email: "nobody@example.com", password: "wrong password entirely" }, {}, false);
    expect(a.res.status).toBe(401); expect(b.res.status).toBe(401);
    expect(a.json).toEqual(b.json);
  });

  it("changes the session id at every login and logs out server-side", async () => {
    const first = cookie;
    await post("logout", {});
    expect((await get()).stage).toBe("none");
    const l = await post("login", { email: " ADA@example.com ", password: PW }, {}, false);
    expect(l.json.stage).toBe("full");
    expect(cookie).not.toBe(first);
    const old = cookie; cookie = first; expect((await get()).stage).toBe("none"); cookie = old; // the old token is dead
  });

  it("enforces TOTP, one-time codes and recovery codes", async () => {
    const { codeAt } = await import("./totp");
    const setup = await post("totp-setup", { password: PW });
    const secret = setup.json.secret as string;
    expect((await post("totp-enable", { code: "000000" })).res.status).toBe(400);
    const step = Math.floor(Date.now() / 30_000);
    const en = await post("totp-enable", { code: codeAt(secret, step) });
    const recovery = en.json.recoveryCodes as string[];
    expect(recovery).toHaveLength(10);
    await post("logout", {});
    // Password alone is no longer enough.
    const l = await post("login", { email: "ada@example.com", password: PW }, {}, false);
    expect(l.json.stage).toBe("mfa");
    expect((await get()).stage).toBe("mfa");
    expect((await post("totp-setup", { password: PW })).res.status).toBe(401); // half-signed-in cannot reach account routes
    // The code used to enable it cannot be replayed; the next step's code works.
    expect((await post("login-totp", { code: codeAt(secret, step) })).res.status).toBe(401);
    const ok = await post("login-totp", { code: codeAt(secret, step + 1) });
    expect(ok.json.stage).toBe("full");
    // A recovery code works once.
    await post("logout", {});
    await post("login", { email: "ada@example.com", password: PW }, {}, false);
    expect((await post("login-totp", { code: recovery[0] })).json.stage).toBe("full");
    await post("logout", {});
    await post("login", { email: "ada@example.com", password: PW }, {}, false);
    expect((await post("login-totp", { code: recovery[0] })).res.status).toBe(401);
  });

  it("destroys a pending session after five wrong codes", async () => {
    await post("logout", {});
    await post("login", { email: "ada@example.com", password: PW }, {}, false);
    for (let i = 0; i < 4; i++) expect((await post("login-totp", { code: "123456" })).res.status).toBe(401);
    expect((await post("login-totp", { code: "123456" })).json.error).toMatch(/Sign in again/);
    expect((await get()).stage).toBe("none");
  });

  it("locks an account/address pair after repeated failures", async () => {
    let last = 0;
    for (let i = 0; i < 8; i++) last = (await post("login", { email: "ada@example.com", password: "nope nope nope nope" }, {}, false)).res.status;
    expect(last).toBe(429);
    // Even the right password is turned away while locked.
    expect((await post("login", { email: "ada@example.com", password: PW }, {}, false)).res.status).toBe(429);
  }, 30_000); // ten deliberately slow password hashes: well over the 5 s default on a busy machine
});
