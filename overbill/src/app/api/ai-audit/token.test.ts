import { afterEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";

describe("ai-audit optional token", () => {
  afterEach(() => { delete process.env.OVERBILL_AI_TOKEN; });
  const mk = (h: Record<string, string> = {}) => new NextRequest("http://localhost:3000/api/ai-audit", { method: "POST", headers: { host: "localhost:3000", "content-type": "application/json", ...h }, body: JSON.stringify({ content: "Patient CPT 99213" }) });
  it("requires the token only when one is configured", async () => {
    const { POST } = await import("./route");
    expect((await POST(mk())).status).toBe(422);
    process.env.OVERBILL_AI_TOKEN = "s3cret";
    expect((await POST(mk())).status).toBe(403);
    expect((await POST(mk({ "x-overbill-token": "wrong" }))).status).toBe(403);
    expect((await POST(mk({ "x-overbill-token": "s3cret" }))).status).toBe(422);
  });
});
