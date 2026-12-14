// @vitest-environment node
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const dir = mkdtempSync(path.join(tmpdir(), "ob-auth-neg-"));
process.env.OVERBILL_DATA_DIR = dir;
process.env.OVERBILL_SERVER_AUTH = "1";
process.env.OVERBILL_BREACH_CHECK = "0";
process.env.OVERBILL_AUTH_SECRET = "test-only-Kd8#pQ2vRm7Lz4Wn9Xc3Tb6Yh1Jf5Ga";

type Route = typeof import("@/app/api/auth/[action]/route");
let route: Route;
beforeAll(async () => { route = await import("@/app/api/auth/[action]/route"); });
afterAll(() => { vi.useRealTimers(); rmSync(dir, { recursive: true, force: true }); });

const H = { host: "localhost:3000", origin: "http://localhost:3000", "content-type": "application/json", "x-overbill-csrf": "1", "user-agent": "vitest" };
const PW = "correct horse purple stapler";
const EMAIL = "ada@example.com";

async function post(action: string, body: unknown, cookie = "") {
  const req = new NextRequest(`http://localhost:3000/api/auth/${action}`, { method: "POST", headers: { ...H, ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) });
  const res = await route.POST(req, { params: Promise.resolve({ action }) });
  return { status: res.status, json: await res.json() as Record<string, unknown>, cookie: res.headers.get("set-cookie")?.split(";")[0] ?? "" };
}
async function stage(cookie: string, headers: Record<string, string> = {}) {
  const res = await route.GET(new NextRequest("http://localhost:3000/api/auth/session", { headers: { ...H, cookie, ...headers } }), { params: Promise.resolve({ action: "session" }) });
  return ((await res.json()) as { stage: string }).stage;
}
const signIn = async () => (await post("login", { email: EMAIL, password: PW })).cookie;

describe("login server refuses", () => {
  it("forged, borrowed, idle and too-old session cookies", async () => {
    const first = (await post("signup", { name: "Ada Lovelace", email: EMAIL, password: PW })).cookie;
    const name = first.split("=")[0];
    expect(await stage(`${name}=${"A".repeat(43)}`)).toBe("none");
    expect(await stage(first)).toBe("full");
    expect(await stage(first, { "user-agent": "someone else" })).toBe("none");

    vi.useFakeTimers({ toFake: ["Date"] });
    const idle = await signIn();
    vi.setSystemTime(Date.now() + 31 * 60_000);
    expect(await stage(idle)).toBe("none");

    const old = await signIn();
    for (let i = 0; i < 29; i++) { vi.setSystemTime(Date.now() + 25 * 60_000); await stage(old); } // kept busy for over 12 hours
    expect(await stage(old)).toBe("none");
    vi.useRealTimers();
  }, 30_000);

  it("replacing an authenticator, stale sessions, and guessing codes across sign-ins", async () => {
    const { codeAt } = await import("./totp");
    const other = await signIn(), mine = await signIn();
    const secret = (await post("totp-setup", { password: PW }, mine)).json.secret as string;
    const enabled = await post("totp-enable", { code: codeAt(secret, Math.floor(Date.now() / 30_000)) }, mine);
    const recovery = enabled.json.recoveryCodes as string[];
    expect(await stage(enabled.cookie)).toBe("full");
    expect(await stage(mine)).toBe("none"); // the session is replaced too
    expect(await stage(other)).toBe("none"); // turning 2FA on signs other devices out
    expect((await post("totp-setup", { password: PW }, enabled.cookie)).status).toBe(409);

    // A code that is wrong for every step the server accepts.
    const now = Math.floor(Date.now() / 30_000);
    const valid = [-2, -1, 0, 1, 2, 3].map((d) => codeAt(secret, now + d));
    const wrong = ["000000", "111111", "222222", "333333", "444444", "555555", "666666"].find((c) => !valid.includes(c))!;
    let pending = "";
    for (let i = 0; i < 10; i++) {
      if (i % 4 === 0) pending = await signIn();
      expect((await post("login-totp", { code: wrong }, pending)).status).toBe(401);
    }
    pending = await signIn();
    expect((await post("login-totp", { code: codeAt(secret, now + 1) }, pending)).status).toBe(429);
    expect((await post("login-totp", { code: recovery[0] }, pending)).status).toBe(200);
  }, 60_000);
});
