import { describe, expect, it } from "vitest";
import { auditInvoice } from "../audit/engine";
import { DEFAULT_CONFIG } from "../audit/types";
import { holdOf } from "../audit/verified";
import { corroborate } from "../forensic/corroborate";
import { auditAll } from "../data/selectors";
import { createSeedState } from "../data/seed";
import { buildReviewCopy, verifyReviewCopy } from "../review-copy";
import { autoConfirmTotal } from "../extraction/auto-confirm";
import type { ExtractedInvoice } from "../extraction/types";
import type { AuditFinding, FindingDecision, Invoice } from "../types";
import { disputeBounds } from "./bounds";
import { calibrate, calibrationFor, mayFold } from "./reliability";
import { voiOf } from "./voi";

const finding = (id: string, amount: string, extra: Partial<AuditFinding> = {}): AuditFinding => ({
  id, invoiceId: "i", ruleId: "unexpected_fee", classification: "REVIEW_NEEDED", severity: "medium", title: id, explanation: "", expected: "", actual: "", difference: "",
  evidence: [], confidence: "medium", confidenceReason: "", uncertainty: "", recommendedAction: "", amountAtRisk: amount, ...extra,
});
const bill = (lines: [string, string, string][], extra: Partial<Invoice> = {}): Invoice => {
  const total = lines.reduce((s, [, q, u]) => s + Number(q) * Math.round(Number(u) * 100), 0) / 100;
  return {
    id: "i", vendorId: "v", vendorName: "Acme", number: "A-1", date: "2026-05-01", dueDate: "2026-05-15", currency: "EUR",
    lineItems: lines.map(([description, quantity, unitPrice], n) => ({ id: `l${n}`, description, quantity, unitPrice, total: (Number(quantity) * Number(unitPrice)).toFixed(2), kind: "item" as const })),
    subtotal: total.toFixed(2), discounts: "0.00", fees: "0.00", taxAmount: "0.00", total: total.toFixed(2), paymentStatus: "unpaid", source: "upload", extraction: "pdf", createdAt: 1, ...extra,
  };
};
const log = (n: number, dismissed: number) => {
  const findings = Array.from({ length: n }, (_, k) => finding(`f${k}`, "1.00"));
  const decisions: Record<string, FindingDecision> = Object.fromEntries(findings.map((f, k) => [f.id, k < dismissed ? "dismissed" : "confirmed"]));
  return calibrate(findings, decisions);
};

describe("calibration from your own decisions", () => {
  it("scores each kind of check and trusts it only with a long, good record", () => {
    expect(log(4, 0).unexpected_fee).toMatchObject({ decided: 4, ece: 450, brier: 202, reliable: false });
    expect(log(30, 0).unexpected_fee!.reliable).toBe(true);
    expect(log(30, 15).unexpected_fee!.reliable).toBe(false);
    expect(mayFold({}, finding("x", "1.00"))).toBe(false);
  });
  it("takes no lesson from sample data", () => {
    const f = finding("a", "1.00"), demo = bill([["Fee", "1", "1.00"]], { source: "demo" });
    expect(calibrationFor([demo], { i: { findings: [f] } }, { a: "confirmed" })).toEqual({});
  });
  it("counts neither open nor held findings", () => {
    expect(calibrate([finding("a", "1.00"), finding("b", "1.00")], { a: "held", b: "open" })).toEqual({});
  });
});

describe("value of looking", () => {
  it("puts an item that alone holds money above a bigger one that only repeats another", () => {
    const inv = bill([["Support", "1", "500.00"], ["Fee", "1", "90.00"]]);
    const a = finding("i:x:line-l0", "500.00"), twin = finding("i:y:line-l0", "500.00"), lone = finding("i:z:line-l1", "90.00");
    const open = [a, twin, lone];
    expect(voiOf(inv, open, [twin], {}).width).toBe(BigInt(0));
    expect(voiOf(inv, open, [lone], {}).width).toBe(BigInt(9000));
    expect(voiOf(inv, open, [a, twin], {}).width).toBe(BigInt(50000));
  });
});

describe("dispute bounds", () => {
  const inv = bill([["Support", "1", "500.00"], ["Fee", "1", "90.00"]], {
    sourceSha256: "a".repeat(64),
    lineProofs: [{ line: 1, confidence: "high", fields: { description: { tier: "read", span: { text: "Fee", start: 10, end: 13 } }, quantity: { tier: "inferred" }, unitPrice: { tier: "inferred" }, total: { tier: "read", span: { text: "90.00", start: 20, end: 25, page: 1 } } } }],
  });
  const sure = finding("i:x:line-l0", "500.00", { classification: "LIKELY_ERROR", confidence: "high", ruleId: "arithmetic" });
  const soft = finding("i:z:line-l1", "90.00");
  it("floors on proven money, caps on everything open, and points at the source", () => {
    const b = disputeBounds({ invoice: inv, findings: [sure, soft] });
    expect([b.floorMinor, b.upperMinor, b.bounded]).toEqual(["50000", "59000", true]);
    const item = b.items.find((x) => x.findingId === soft.id)!;
    expect(item).toMatchObject({ rule: "unexpected_fee", inFloor: false });
    expect(item.lines[0].spans.map((s) => [s.field, s.start, s.end])).toEqual([["description", 10, 13], ["total", 20, 25]]);
    expect(item.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(disputeBounds({ invoice: inv, findings: [sure, soft] }).sha256).toBe(b.sha256);
  });
  it("moves with your decisions and gives up the floor when a figure cannot be read", () => {
    expect(disputeBounds({ invoice: inv, findings: [sure, soft], decisions: { [soft.id]: "confirmed", [sure.id]: "dismissed" } })).toMatchObject({ floorMinor: "9000", upperMinor: "9000" });
    expect(disputeBounds({ invoice: inv, findings: [sure], interval: { kind: "withheld", reasons: ["unread"] } })).toMatchObject({ floorMinor: "0", bounded: false });
  });
});

/** A seeded generator, so a failure can be replayed. */
const rng = (seed: number) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
const bump = (v: string, cents: number) => ((Math.round(Number(v) * 100) + cents) / 100).toFixed(2);
/** Each one damages the figures, the way a bad read or an edited document would. */
const MUTATIONS: ((i: Invoice, r: () => number) => Invoice)[] = [
  (i, r) => ({ ...i, total: bump(i.total, 1 + Math.floor(r() * 500)) }),
  (i, r) => { const at = Math.floor(r() * i.lineItems.length); return { ...i, lineItems: i.lineItems.map((l, k) => (k === at ? { ...l, total: bump(l.total, 1 + Math.floor(r() * 500)) } : l)) }; },
  (i) => ({ ...i, lineItems: i.lineItems.slice(1) }),
  (i) => ({ ...i, lineItems: [...i.lineItems, { ...i.lineItems[0], id: `${i.lineItems[0]?.id}-copy` }] }),
  (i) => ({ ...i, date: "05/04/2026" }),
  (i) => ({ ...i, extraction: "ocr", ocrConfidence: 20 }),
];
const base = (r: () => number) => bill(Array.from({ length: 2 + Math.floor(r() * 4) }, (_, k) => [`Service ${"ABCDEF"[k]}`, String(1 + Math.floor(r() * 4)), (5 + Math.floor(r() * 9000) / 100).toFixed(2)] as [string, string, string]));
const run = (i: Invoice) => auditInvoice(i, { today: "2026-06-01", invoices: [i], contractRates: [], config: DEFAULT_CONFIG });
/** Abstaining or objecting: the bill is held for a person, or something is raised. */
const stopped = (i: Invoice) => holdOf(i) !== null || run(i).classification !== "CLEAR";

describe("adversarial mutation replay", () => {
  it("never passes a damaged bill silently, and abstains no less as damage piles up", () => {
    const figures = (i: Invoice) => JSON.stringify([i.total, i.date, i.extraction, i.lineItems.map((l) => [l.description, l.quantity, l.unitPrice, l.total]).sort()]);
    const silent: string[] = [];
    let damaged = 0, undone = 0;
    for (let seed = 1; seed <= 400; seed++) {
      const r = rng(seed);
      let i = base(r), was = false;
      const clean = figures(i);
      expect(stopped(i), `seed ${seed} clean`).toBe(false);
      for (let step = 1; step <= 3; step++) {
        const m = Math.floor(r() * MUTATIONS.length);
        i = MUTATIONS[m](i, r);
        // A copied line followed by a dropped one can put the original figures back. That bill is not damaged any more.
        if (figures(i) === clean) { undone++; was = false; continue; }
        const now = stopped(i);
        damaged++;
        if (!now) silent.push(`seed ${seed} step ${step} mutation ${m}${was ? " after being stopped" : ""}`);
        was = now;
      }
    }
    expect(silent).toEqual([]); // so abstention never falls from one damaged version of a bill to the next
    expect(damaged + undone).toBe(1200);
    expect(undone).toBeLessThan(60);
  });

  it("never auto-confirms a total the lines do not reach", () => {
    for (let seed = 1; seed <= 300; seed++) {
      const r = rng(seed), i = base(r);
      const good: ExtractedInvoice = { vendorName: "Acme", number: "A-1", date: i.date, dueDate: i.dueDate, currency: "EUR", lines: i.lineItems, subtotal: i.subtotal, discounts: "0.00", fees: "0.00", taxAmount: "0.00", total: i.total, lowConfidence: ["total"], method: "text" };
      expect(autoConfirmTotal(good, `Total ${good.total}`).lowConfidence).toEqual([]);
      const total = bump(i.total, 1 + Math.floor(r() * 500));
      const bad = { ...good, total };
      expect(autoConfirmTotal(bad, `Total ${total}`)).toBe(bad);
    }
  });

  it("never lets more kinds of check fold as dismissals are added, and ranking writes no decision", () => {
    let trusted = 2;
    for (let dismissed = 0; dismissed <= 40; dismissed++) {
      const now = log(40, dismissed).unexpected_fee!.reliable ? 1 : 0;
      expect(now).toBeLessThanOrEqual(trusted);
      trusted = now;
    }
    const inv = bill([["Support", "1", "500.00"]]);
    const two = [finding("i:x:line-l0", "500.00"), finding("i:y:line-l0", "500.00", { ruleId: "price_history" })];
    expect(corroborate(inv, two)).toHaveLength(1); // one question, but unproven checks may not be decided together
    expect(two.every((f) => !mayFold({}, f))).toBe(true);
  });
});

describe("review copy", () => {
  it("widens the range for a figure in doubt, carries no source words, and still verifies", () => {
    const state = { ...createSeedState(), invoices: [bill([["Zebrafish tank", "1", "500.00"]], { total: "520.00", subtotal: "500.00" })], decisions: {}, recovery: [] };
    const made = buildReviewCopy(state, auditAll(state), { today: "2026-06-01" });
    if (!made.ok) throw new Error(made.reason);
    const [b] = made.copy.bounds;
    expect(b.upperMinor === b.floorMinor && b.bounded).toBe(false); // a total that does not add up is not one settled figure
    expect(JSON.stringify(made.copy.bounds)).not.toContain("Zebrafish");
    expect(verifyReviewCopy(made.json).ok).toBe(true);
  });
});
