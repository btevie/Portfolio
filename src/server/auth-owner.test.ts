// @vitest-environment node
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { configProblems } from "./config";

/** A fresh server must not belong to whoever finds it first, and bots must not use up the sign-up allowance. */
const dir = mkdtempSync(path.join(tmpdir(), "ob-own-"));
const CODE = "owner-setup-code-9f3K2m";
Object.assign(process.env, {
  OVERBILL_DATA_DIR: dir, OVERBILL_SERVER_AUTH: "1", OVERBILL_AUTH_SECRET: "test-only-Kd8#pQ2vRm7Lz4Wn9Xc3Tb6Yh1Jf5Ga", OVERBILL_SETUP_CODE: CODE,
  OVERBILL_ALLOW_SIGNUP: "1", OVERBILL_MAIL_WEBHOOK: "https://mail.test/send", OVERBILL_PUBLIC_URL: "https://bills.test",
  OVERBILL_BREACH_CHECK: "0", OVERBILL_TURNSTILE_SECRET: "test-turnstile",
});
delete process.env.OVERBILL_TRUST_PROXY;

const ORIGIN = "https://bills.test";
type Route = typeof import("@/app/api/auth/[action]/route");
let route: Route;
beforeAll(async () => {
  vi.stubGlobal("fetch", async (url: string, init?: { body?: string | URLSearchParams }) =>
    url.includes("siteverify") ? Response.json({ success: (init!.body as URLSearchParams).get("response") === "human" }) : new Response("ok"));
  route = await import("@/app/api/auth/[action]/route");
});
afterAll(() => { vi.unstubAllGlobals(); delete process.env.OVERBILL_SETUP_CODE; delete process.env.OVERBILL_TURNSTILE_SECRET; rmSync(dir, { recursive: true, force: true }); });

const signup = async (extra: Record<string, string>, email = "owner@example.com") => {
  const req = new NextRequest(`${ORIGIN}/api/auth/signup`, { method: "POST", headers: { host: "bills.test", origin: ORIGIN, "content-type": "application/json", "x-overbill-csrf": "1" }, body: JSON.stringify({ name: "Owner Person", email, password: "correct horse purple stapler", ...extra }) });
  const res = await route.POST(req, { params: Promise.resolve({ action: "signup" }) });
  return { status: res.status, json: await res.json() as Record<string, unknown> };
};
const session = async () => (await route.GET(new NextRequest(`${ORIGIN}/api/auth/session`, { headers: { host: "bills.test" } }), { params: Promise.resolve({ action: "session" }) })).json() as Promise<Record<string, unknown>>;

describe("claiming a fresh server", () => {
  it("needs the setup code, which bots and guessers cannot block the owner from using", async () => {
    expect((await session()).setup).toBe(true);
    for (let i = 0; i < 40; i++) expect((await signup({ challenge: "human" }, `stranger${i}@example.com`)).status).toBe(403);
    expect((await signup({ challenge: "human", setupCode: "owner-setup-code-wrong!" })).status).toBe(403);
    for (let i = 0; i < 40; i++) expect((await signup({ setupCode: CODE, challenge: "bot" })).status).toBe(403);
    const owner = await signup({ setupCode: CODE, challenge: "human" });
    expect([owner.status, owner.json.stage]).toEqual([200, "full"]);
    expect((await session()).setup).toBeUndefined();
  }, 30_000);

  it("after that, requests that fail the bot check use none of the shared sign-up allowance", async () => {
    for (let i = 0; i < 40; i++) expect((await signup({ challenge: "bot" }, `bot${i}@example.com`)).status).toBe(403);
    expect((await signup({ challenge: "human" }, "colleague@example.com")).json.stage).toBe("verify");
  }, 30_000);

  it("refuses a short setup code at startup", () => {
    const env = { OVERBILL_SERVER_AUTH: "1", OVERBILL_AUTH_SECRET: process.env.OVERBILL_AUTH_SECRET };
    expect(configProblems({ ...env, OVERBILL_SETUP_CODE: "short" })).toHaveLength(1);
    expect(configProblems({ ...env, OVERBILL_SETUP_CODE: CODE })).toEqual([]);
  });
});
