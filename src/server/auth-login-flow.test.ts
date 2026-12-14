// @vitest-environment node
import { mkdtempSync, rmSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const dir = mkdtempSync(path.join(tmpdir(), "ob-flow-"));
process.env.OVERBILL_DATA_DIR = dir;
process.env.OVERBILL_SERVER_AUTH = "1";
process.env.OVERBILL_AUTH_SECRET = "test-only-Kd8#pQ2vRm7Lz4Wn9Xc3Tb6Yh1Jf5Ga";
delete process.env.OVERBILL_BREACH_CHECK;

// The leak service is faked: whatever is in \`leaked\` counts as breached.
const leaked = new Set<string>();
const sha = (s: string) => createHash("sha1").update(s).digest("hex").toUpperCase();
vi.stubGlobal("fetch", async (url: string) => new Response([...leaked].map(sha).filter((h) => url.endsWith(h.slice(0, 5))).map((h) => `${h.slice(5)}:9`).join("\\n")));

type Route = typeof import("@/app/api/auth/[action]/route");
let route: Route;
beforeAll(async () => { route = await import("@/app/api/auth/[action]/route"); });
afterAll(() => { vi.unstubAllGlobals(); rmSync(dir, { recursive: true, force: true }); });

const H = { host: "localhost:3000", origin: "http://localhost:3000", "content-type": "application/json", "x-overbill-csrf": "1", "user-agent": "vitest" };
async function post(action: string, body: unknown, cookie = "") {
  const res = await route.POST(new NextRequest(`http://localhost:3000/api/auth/${action}`, { method: "POST", headers: { ...H, ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) }), { params: Promise.resolve({ action }) });
  const session = /(ob_session|ob_mfa_challenge)=[^;,]+/.exec(res.headers.get("set-cookie") ?? "")?.[0];
  return { status: res.status, json: await res.json() as Record<string, unknown>, cookie: session ?? "" };
}
const stageOf = async (cookie: string) => (await (await route.GET(new NextRequest("http://localhost:3000/api/auth/session", { headers: { ...H, cookie } }), { params: Promise.resolve({ action: "session" }) })).json() as { stage: string }).stage;

const EMAIL = "ada@example.com", PW = "correct horse purple stapler", PW2 = "velvet anchor mosaic lantern", PW3 = "quiet harbor orbit thimble";

describe("sign-in flow", { timeout: 60_000 }, () => {
  it("refuses extra fields and replaces whatever session the request arrived with", async () => {
    expect((await post("signup", { name: "Ada Lovelace", email: EMAIL, password: PW, role: "admin", stage: "full" })).status).toBe(400);
    const first = await post("signup", { name: "Ada Lovelace", email: EMAIL, password: PW });
    expect(first.status).toBe(200);
    expect((await post("login", { email: EMAIL, password: PW, userId: "someone-else" })).status).toBe(400);
    const next = await post("login", { email: EMAIL, password: PW }, first.cookie);
    expect(next.cookie).not.toBe(first.cookie);
    expect(await stageOf(first.cookie)).toBe("none");
    expect(await stageOf(next.cookie)).toBe("full");
  });

  it("asks for the password again before adding an authenticator", async () => {
    const { cookie } = await post("login", { email: EMAIL, password: PW });
    expect((await post("totp-setup", {}, cookie)).status).toBe(400);
    expect((await post("totp-setup", { password: "not the password" }, cookie)).status).toBe(401);
    expect((await post("totp-setup", { password: PW }, cookie)).status).toBe(200);
  });

  it("holds a sign-in with a leaked password until it is replaced", async () => {
    leaked.add(PW);
    const held = await post("login", { email: EMAIL, password: PW });
    expect(held.json).toEqual({ ok: true, stage: "reset", code: "PASSWORD_COMPROMISED_RESET_REQUIRED" });
    expect((await post("totp-setup", { password: PW }, held.cookie)).status).toBe(401); // not signed in
    expect((await post("password-reset", { next: PW }, held.cookie)).status).toBe(400);
    const done = await post("password-reset", { next: PW2 }, held.cookie);
    expect(done.json.stage).toBe("full");
    expect(await stageOf(done.cookie)).toBe("full");
    expect((await post("password-reset", { next: PW3 }, held.cookie)).status).toBe(401); // used up
    expect((await post("password-reset", { next: PW3 }, done.cookie)).status).toBe(401); // a full session is not a reset pass
    expect((await post("password", { current: PW2, next: PW }, done.cookie)).status).toBe(400); // nor can the leaked one return
  });

  it("asks for the second factor before the new password", async () => {
    const { codeAt } = await import("./totp");
    const { cookie } = await post("login", { email: EMAIL, password: PW2 });
    const secret = (await post("totp-setup", { password: PW2 }, cookie)).json.secret as string;
    const step = Math.floor(Date.now() / 30_000);
    expect((await post("totp-enable", { code: codeAt(secret, step - 1) }, cookie)).status).toBe(200);
    leaked.add(PW2);
    const held = await post("login", { email: EMAIL, password: PW2 });
    expect(held.json.stage).toBe("mfa");
    expect((await post("password-reset", { next: PW3 }, held.cookie)).status).toBe(401);
    const second = await post("login-totp", { code: codeAt(secret, step) }, held.cookie);
    expect(second.json).toEqual({ ok: true, stage: "reset", code: "PASSWORD_COMPROMISED_RESET_REQUIRED" });
    expect((await post("password-reset", { next: PW3 }, second.cookie)).json.stage).toBe("full");
  });

  it("counts guesses sent all at once", async () => {
    const codes = (await Promise.all(Array.from({ length: 12 }, () => post("login", { email: "burst@example.com", password: "wrong password entirely" })))).map((r) => r.status);
    expect(codes.filter((c) => c === 401)).toHaveLength(5);
    expect(codes.filter((c) => c === 429)).toHaveLength(7);
  });

  it("counts an IPv6 /64 as one address", async () => {
    const { network } = await import("./http");
    expect(network("2001:db8:1:2::1")).toBe(network("2001:0DB8:0001:0002:ffff:ffff:ffff:ffff"));
    expect(network("2001:db8:1:2::1")).not.toBe(network("2001:db8:1:3::1"));
    expect(network("::ffff:203.0.113.7")).toBe("203.0.113.7");
    expect(network("203.0.113.7")).toBe("203.0.113.7");
  });
});
