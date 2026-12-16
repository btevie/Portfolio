// @vitest-environment node
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const dir = mkdtempSync(path.join(tmpdir(), "ob-conc-"));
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
process.env.OVERBILL_BREACH_CHECK = "0";
const NEW = "brand new lantern orchard phrase";
const login = (pw: string) => post("login", { email: "ada@example.com", password: pw }, {}, false);
const sessionOf = async (set: string | null) => { cookie = set?.split(";")[0] ?? ""; return (await get()).stage; };

describe("requests that arrive together", () => {
  let owner = "";
  it("signs up the owner", async () => {
    expect((await post("signup", { name: "Ada Lovelace", email: "ada@example.com", password: PW })).res.status).toBe(200);
    owner = cookie;
  });

  it("leaves no session for the old password once it has been changed", async () => {
    const slow = login(PW);
    cookie = owner;
    const changed = post("password", { current: PW, next: NEW });
    const [l, c] = await Promise.all([slow, changed]);
    expect(c.res.status).toBe(200);
    // Either the login finished first and was signed out by the change, or it finished second and was refused.
    if (l.res.status === 200) expect(await sessionOf(l.set)).toBe("none");
    else expect(l.res.status).toBe(401);
    owner = c.set?.split(";")[0] ?? "";
  }, 30_000);

  it("accepts only one of two password changes made at once", async () => {
    cookie = owner;
    const both = await Promise.all(["first replacement lantern phrase", "second replacement lantern phrase"].map((next) => post("password", { current: NEW, next })));
    expect(both.filter((r) => r.res.status === 200)).toHaveLength(1);
  }, 30_000);

  it("checks no more parallel guesses than the limit allows", async () => {
    const all = await Promise.all(Array.from({ length: 12 }, (_, i) => login(`wrong guess number ${i}`)));
    expect(all.filter((r) => r.res.status === 401)).toHaveLength(5);
    expect(all.filter((r) => r.res.status === 429)).toHaveLength(7);
  }, 30_000);

  it("turns a made-up session cookie away from the local AI reader", async () => {
    const ai = await import("@/app/api/ai-audit/route");
    const req = new NextRequest("http://localhost:3000/api/ai-audit", { method: "POST", headers: { ...H, cookie: "ob_session=made-up" }, body: JSON.stringify({ content: "Invoice total 10" }) });
    expect((await ai.POST(req)).status).toBe(401);
  });
});
