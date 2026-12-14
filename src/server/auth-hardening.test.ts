// @vitest-environment node
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { configProblems } from "./config";

const dir = mkdtempSync(path.join(tmpdir(), "ob-hard-"));
Object.assign(process.env, {
  OVERBILL_DATA_DIR: dir, OVERBILL_SERVER_AUTH: "1", OVERBILL_AUTH_SECRET: "test-only-Kd8#pQ2vRm7Lz4Wn9Xc3Tb6Yh1Jf5Ga",
  OVERBILL_ALLOW_SIGNUP: "1", OVERBILL_MAIL_WEBHOOK: "https://mail.test/send", OVERBILL_PUBLIC_URL: "https://bills.test",
});
delete process.env.OVERBILL_BREACH_CHECK;
delete process.env.OVERBILL_TRUST_PROXY;

const LEAKED = "leaked long password value";
const sha1 = createHash("sha1").update(LEAKED).digest("hex").toUpperCase();
const mails: { to: string; text: string }[] = [];
const asked: string[] = [];
type Route = typeof import("@/app/api/auth/[action]/route");
let route: Route;
beforeAll(async () => {
  vi.stubGlobal("fetch", async (url: string, init?: { body?: string }) => {
    if (url.startsWith("https://mail.test")) { mails.push(JSON.parse(init!.body!)); return new Response("ok"); }
    asked.push(url);
    return new Response(`${sha1.slice(5)}:42\r\n${"0".repeat(35)}:0`);
  });
  route = await import("@/app/api/auth/[action]/route");
});
afterAll(() => { vi.unstubAllGlobals(); rmSync(dir, { recursive: true, force: true }); });

async function post(action: string, body: unknown, cookie = "") {
  const req = new NextRequest(`http://localhost:3000/api/auth/${action}`, { method: "POST", headers: { host: "localhost:3000", origin: "https://bills.test", "content-type": "application/json", "x-overbill-csrf": "1", ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) });
  const res = await route.POST(req, { params: Promise.resolve({ action }) });
  const device = /ob_device=([^;,]+)/.exec(res.headers.get("set-cookie") ?? "")?.[1];
  return { status: res.status, json: await res.json() as Record<string, unknown>, device: device ? `ob_device=${device}` : "" };
}
const PW = "correct horse purple stapler";
const tokenIn = (text: string) => /#confirm=([\w-]+)/.exec(text)![1];
let device = "";

describe("login server hardening", { timeout: 60_000 }, () => {
  it("refuses a leaked password, sending only five characters of its hash", async () => {
    const r = await post("signup", { name: "Owner Person", email: "owner@example.com", password: LEAKED });
    expect(r.status).toBe(400);
    expect(asked).toEqual([`https://api.pwnedpasswords.com/range/${sha1.slice(0, 5)}`]);
  });

  it("answers a new and a taken address alike, and makes the account only after email and password", async () => {
    const owner = await post("signup", { name: "Owner Person", email: "owner@example.com", password: PW });
    expect(owner.json.stage).toBe("full");
    device = owner.device;
    const fresh = await post("signup", { name: "New Person", email: "new@example.com", password: PW });
    const taken = await post("signup", { name: "New Person", email: "owner@example.com", password: PW });
    expect(fresh.json).toEqual({ ok: true, stage: "verify" });
    expect([taken.status, taken.json]).toEqual([fresh.status, fresh.json]);
    expect(mails.map((m) => m.to)).toEqual(["new@example.com", "owner@example.com"]);
    expect(mails[1].text).not.toContain("#confirm=");
    expect((await post("login", { email: "new@example.com", password: PW })).status).toBe(401);
    const token = tokenIn(mails[0].text);
    expect((await post("confirm", { token, password: "not the chosen password" })).status).toBe(401);
    expect((await post("confirm", { token, password: PW })).json.stage).toBe("full");
    expect((await post("confirm", { token, password: PW })).status).toBe(401); // a link works once
  });

  it("lets a browser that signed in before get in while strangers are locked out", async () => {
    for (let i = 0; i < 6; i++) await post("login", { email: "owner@example.com", password: "nope nope nope nope" });
    expect((await post("login", { email: "owner@example.com", password: PW })).status).toBe(429);
    expect((await post("login", { email: "owner@example.com", password: PW }, "ob_device=forged.value")).status).toBe(429);
    expect((await post("login", { email: "owner@example.com", password: PW }, device)).status).toBe(200);
  }, 30_000);

  it("names unsafe startup settings", () => {
    expect(configProblems({})).toEqual([]);
    expect(configProblems({ OVERBILL_SERVER_AUTH: "1", NODE_ENV: "production" })).toHaveLength(2); // no secret, no public address
    expect(configProblems({ OVERBILL_SERVER_AUTH: "1", OVERBILL_AUTH_SECRET: "short" })).toHaveLength(1);
    expect(configProblems({ OVERBILL_SERVER_AUTH: "1", OVERBILL_ALLOW_SIGNUP: "1" })).toHaveLength(3); // no secret, mail or address
  });
});
