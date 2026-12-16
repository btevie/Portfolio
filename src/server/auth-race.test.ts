// @vitest-environment node
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";
import { afterAll, describe, expect, it } from "vitest";

const dir = mkdtempSync(path.join(tmpdir(), "ob-race-"));
process.env.OVERBILL_DATA_DIR = dir;
process.env.OVERBILL_SERVER_AUTH = "1";
process.env.OVERBILL_AUTH_SECRET = "test-only-Kd8#pQ2vRm7Lz4Wn9Xc3Tb6Yh1Jf5Ga";
process.env.OVERBILL_BREACH_CHECK = "0";
delete process.env.OVERBILL_ALLOW_SIGNUP;
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("first-owner sign-up", () => {
  it("lets only one of several simultaneous sign-ups become the owner", async () => {
    const route = await import("@/app/api/auth/[action]/route");
    const signup = (email: string) => route.POST(new NextRequest("http://localhost:3000/api/auth/signup", {
      method: "POST",
      headers: { host: "localhost:3000", origin: "http://localhost:3000", "content-type": "application/json", "x-overbill-csrf": "1" },
      body: JSON.stringify({ name: "Owner Person", email, password: "correct horse purple stapler" }),
    }), { params: Promise.resolve({ action: "signup" }) });
    const statuses = (await Promise.all(["a@example.com", "b@example.com", "c@example.com"].map(signup))).map((r) => r.status);
    expect(statuses.sort()).toEqual([200, 403, 403]);
  }, 30_000);
});
