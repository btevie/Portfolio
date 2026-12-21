import { describe, expect, it } from "vitest";
import { disputePackHtml } from "./dispute-kit";
import { plainText } from "./plain-text";
import { inspectWorkspace, workspaceFile } from "./guard/sovereignty";
import { createSeedState } from "./data/seed";
import { SCHEMA_VERSION } from "./data/snapshot";

const kit = { request: "refund", rule: "arithmetic", why: "Line total does not match.", uncertainty: "Automated.", confirmed: false, invoiceFacts: [["Number", "A-1"]], calculation: [["Expected", "10.00"]], evidence: ["Stated 12.00"], lines: [{ description: "Widget", quantity: "1", unitPrice: "10.00", total: "12.00", kind: "item" }], citations: [], subject: "s" } as unknown as Parameters<typeof disputePackHtml>[2];
const inv = { number: "A-1", vendorName: "Acme", currency: "EUR", total: "12.00" };
const SHA = "a".repeat(64);

describe("printable dispute pack", () => {
  const html = disputePackHtml(inv, { amountAtRisk: "2.00", confidence: "high" }, kit, "Hello", new Date("2026-12-19T10:00:00Z"), { source: { sha256: SHA, ingestedAt: "2026-12-18T09:30:00.000Z" } });
  it("states the overcharge in plain English and exact cents", () => { expect(html).toMatch(/EUR 2\.00 of this EUR 12\.00 bill may have been charged in error/); });
  it("prints the SHA-256 and ingestion time", () => { expect(html).toContain(SHA); expect(html).toContain("2026-12-18 09:30:00 UTC"); });
  it("is always light, with tabular figures and print rules", () => { expect(html).toMatch(/color-scheme:light only/); expect(html).toMatch(/font-variant-numeric:tabular-nums/); expect(html).toMatch(/@media print\{html,body\{background:#fff!important;color:#000!important\}/); expect(html).not.toMatch(/prefers-color-scheme:\s*dark/); });
  it("leaves out a malformed fingerprint rather than printing it", () => {
    const bad = disputePackHtml(inv, { amountAtRisk: "2.00", confidence: "high" }, kit, "Hi", new Date(), { source: { sha256: "xyz<script>", ingestedAt: "nope" } });
    expect(bad).not.toContain("xyz<script>"); expect(bad).not.toContain("SHA-256 of the bill as read");
  });
  it("says so when nothing is at stake", () => { expect(disputePackHtml(inv, { amountAtRisk: "0.00", confidence: "low" }, kit, "Hi")).toMatch(/no amount is at stake/); });
});

describe("copied letters paste as plain text", () => {
  it("removes hidden characters, carriage returns and smart punctuation, and keeps every figure", () => {
    const raw = "Dear\u00a0Acme,\r\n\u200bI was charged \u20ac12.00 \u2013 not \u20ac10.00\u2026 \u201cplease\u201d fix\u2019s\u202e\u0007  \r\n\r\n\r\n\r\nThanks   \u2028";
    const out = plainText(raw);
    expect(out).toBe('Dear Acme,\nI was charged \u20ac12.00 - not \u20ac10.00... "please" fix\'s\n\nThanks');
    expect(out).not.toMatch(/[\u0000-\u0008\r\u200b-\u200f\u202a-\u202e\u2028\u00a0]/);
  });
  it("is idempotent and leaves tables of numbers alone", () => { const t = "Qty\tPrice\n1\t10.00\n2\t1,234.50"; expect(plainText(t)).toBe(t); expect(plainText(plainText(t))).toBe(t); });
});

describe("versioned backup", () => {
  const raw = () => workspaceFile(createSeedState(), null, undefined, undefined, new Date("2026-12-19T00:00:00Z"));
  it("tags the file with its kind, format and data layout", () => { const x = JSON.parse(raw()); expect(x).toMatchObject({ kind: "overbill-workspace", version: 3, schema: SCHEMA_VERSION }); });
  it("restores a backup that a later version added unknown top-level fields to", () => { const x = JSON.parse(raw()); x.futureField = { a: 1 }; const r = inspectWorkspace(JSON.stringify(x)); expect(r.ok).toBe(true); });
  it("refuses, without changing anything, a backup with a newer layout", () => { const x = JSON.parse(raw()); x.schema = SCHEMA_VERSION + 1; expect(inspectWorkspace(JSON.stringify(x))).toMatchObject({ ok: false, reason: "newer" }); });
  it("reads a backup that has no schema tag as the layout it was made with", () => { const x = JSON.parse(raw()); delete x.schema; x.version = 2; delete x.manifest; expect(inspectWorkspace(JSON.stringify(x)).ok).toBe(true); });
  it("round-trips the same data and notices a changed byte", () => {
    const a = raw(), r = inspectWorkspace(a);
    expect(r.ok && r.ws.integrity).toBe("verified");
    expect(inspectWorkspace(a.replace(/"currency": "/, '"currency": "X')).ok).toBe(false);
  });
});
