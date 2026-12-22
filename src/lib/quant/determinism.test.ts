/**
 * The audit must give the same answer for the same bills, every time, in any order, and a change to what it says must be a deliberate one.
 * `engine-version.json` holds a fingerprint of the audit's output over a fixed suite. When a rule changes, this test fails until the version
 * is bumped and the fingerprint refreshed: `UPDATE_ENGINE_FINGERPRINT=1 npx vitest run src/lib/quant/determinism`.
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { auditInvoice } from "../audit/engine";
import { canonical, sha256Hex } from "../state-ledger";
import { makeSuite } from "./backtest/generate";
import { describeEvidence } from "./evidence";
import { inputsDigest, provenanceOf, sealFindings, verifySealed } from "./provenance";

const FILE = path.join(import.meta.dirname, "engine-version.json");
const suite = makeSuite(8, 500);
const run = (c: (typeof suite)[number]) => auditInvoice(c.inv, c.context).findings;

describe("audit determinism", () => {
  it("gives identical findings for identical inputs, run twice", () => { for (const c of suite) expect(canonical(run(c))).toBe(canonical(run(c))); });
  it("does not care what order the earlier bills arrive in", () => {
    for (const c of suite) {
      const flipped = { ...c.context, invoices: [...c.context.invoices].reverse() };
      expect(canonical(auditInvoice(c.inv, flipped).findings)).toBe(canonical(run(c)));
    }
  });
  it("gives identical evidence, intervals included", () => { for (const c of suite) { const f = run(c); expect(canonical([...describeEvidence(c.inv, c.context, f)])).toBe(canonical([...describeEvidence(c.inv, c.context, f)])); } });
  it("matches the recorded fingerprint, or the version was bumped on purpose", () => {
    const fp = sha256Hex(canonical(suite.map((c) => run(c).map((f) => ({ id: f.id, a: f.amountAtRisk, c: f.confidence, t: f.title })))));
    const rec = JSON.parse(readFileSync(FILE, "utf8")) as { version: string; fingerprint: string };
    if (process.env.UPDATE_ENGINE_FINGERPRINT === "1" || rec.fingerprint === "unset") { writeFileSync(FILE, JSON.stringify({ version: rec.version, fingerprint: fp }, null, 2) + "\n"); return; }
    expect(fp, "The audit's output changed. If that is intended, bump `version` in engine-version.json and refresh the fingerprint (UPDATE_ENGINE_FINGERPRINT=1).").toBe(rec.fingerprint);
  });
});

describe("provenance", () => {
  const c = suite.find((x) => x.kind === "price_hike")!, findings = run(c);
  it("is stable for the same inputs and changes when any input changes", () => {
    expect(inputsDigest(c.inv, c.context)).toBe(inputsDigest(c.inv, { ...c.context, invoices: [...c.context.invoices].reverse() }));
    const edited = { ...c.inv, total: "999.99" };
    expect(inputsDigest(edited, c.context)).not.toBe(inputsDigest(c.inv, c.context));
    const older = { ...c.context, invoices: c.context.invoices.slice(1) };
    expect(inputsDigest(c.inv, older)).not.toBe(inputsDigest(c.inv, c.context));
  });
  it("records the rule, version, what it was compared with and the figures it cites", () => {
    expect(findings.length).toBeGreaterThan(0);
    const p = provenanceOf(findings[0], c.inv, c.context);
    expect(p.engineVersion).toMatch(/^\d{4}\.\d+\.\d+$/);
    expect(p.comparedWith.length).toBe(c.context.invoices.length);
    expect(p.cites.amountAtRisk).toBe(findings[0].amountAtRisk);
  });
  it("the sealed chain catches an edited, dropped or reordered record", () => {
    const recs = findings.map((f) => provenanceOf(f, c.inv, c.context)), s = sealFindings(recs);
    expect(verifySealed(s)).toBe(true);
    expect(verifySealed({ ...s, records: [{ ...recs[0], cites: { ...recs[0].cites, amountAtRisk: "0.01" } }, ...recs.slice(1)] })).toBe(false);
    if (recs.length > 1) { expect(verifySealed({ ...s, records: recs.slice(1), links: s.links.slice(1) })).toBe(false); expect(verifySealed({ ...s, records: [...recs].reverse() })).toBe(false); }
    expect(verifySealed(sealFindings([]))).toBe(true);
  });
});
