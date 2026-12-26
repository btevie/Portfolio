// @vitest-environment node
import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { POST } from "./route";

const body = {
  key: "",
  invoice: { number: "INV-1", vendorName: "Acme", currency: "EUR", total: "120.00" },
  finding: { amountAtRisk: "20.00", confidence: "high" },
  kit: { request: "explain", rule: "Sum", why: "It does not add up.", uncertainty: "Check it.", confirmed: false, invoiceFacts: [["Number", "INV-1"]], calculation: [["Total", "120.00"]], evidence: ["Line 2"], lines: [], citations: [] },
  message: "<script>alert(1)</script> Dear Jane",
  redact: true,
  terms: ["Jane"],
};
const H = { host: "localhost:3000", origin: "http://localhost:3000", "content-type": "application/json", "x-overbill-csrf": "1" };
const send = (b: unknown, headers: Record<string, string> = {}) => POST(new NextRequest("http://localhost:3000/api/pro/dispute-pack", { method: "POST", headers: { ...H, ...headers }, body: JSON.stringify(b) }));

afterEach(() => vi.unstubAllEnvs());

describe("dispute pack server", () => {
  it("builds an escaped, masked pack while the paywall is off", async () => {
    const res = await send(body);
    expect(res.status).toBe(200);
    const { html } = (await res.json()) as { html: string };
    expect(html).toContain("INV-1");
    expect(html).not.toContain("<script>alert");
    expect(html).not.toContain("Jane");
  });
  it("refuses a missing or forged licence when the paywall is on", async () => {
    vi.stubEnv("NEXT_PUBLIC_PAYWALL", "1");
    expect((await send(body)).status).toBe(402);
    const forged = `OB1.${Buffer.from('{"v":1,"plan":"pro","id":"x"}').toString("base64url")}.${"A".repeat(86)}`;
    expect((await send({ ...body, key: forged })).status).toBe(402);
  });
  it("refuses a medical bill", async () => {
    expect((await send({ ...body, invoice: { ...body.invoice, vendorName: "City Hospital" } })).status).toBe(422);
  });
  it("checks the origin against the configured public address when a proxy rewrites Host", async () => {
    vi.stubEnv("OVERBILL_PUBLIC_URL", "https://bills.example");
    expect((await send(body, { origin: "https://bills.example" })).status).toBe(200);
    expect((await send(body)).status).toBe(403);
    expect((await send(body, { origin: "http://bills.example" })).status).toBe(403);
  });
  it("refuses other sites, extra fields and oversized bodies", async () => {
    expect((await send(body, { origin: "http://evil.example" })).status).toBe(403);
    expect((await send({ ...body, isAdmin: true })).status).toBe(400);
    expect((await send({ ...body, message: "x".repeat(250_000) })).status).toBe(413);
  });
});
