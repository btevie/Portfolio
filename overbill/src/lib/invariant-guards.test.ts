import { describe, expect, it } from "vitest";
import { fxCorridor, invariantFindings } from "./audit/invariants";
import { closureBlocks } from "./closure";
import { createSeedState } from "./data/seed";
import { crossChecked, needsSecondReading } from "./extraction/cross-modal";
import type { ExtractedInvoice } from "./extraction/types";
import { shadowDiff, templateOf, templateSplit } from "./fixtures/evaluation";
import type { Run } from "./fixtures/pipeline";
import type { Fixture } from "./fixtures/schema";
import type { Statement } from "./recon/reconcile";
import type { Invoice } from "./types";

const read = (total: string): ExtractedInvoice => ({ currency: "EUR", total, lowConfidence: [], lines: [{ total }] }) as unknown as ExtractedInvoice;
const bill = (): Invoice => ({ ...createSeedState().invoices.find((i) => !i.isCredit)!, source: "upload" });

describe("second reading", () => {
  it("is asked for on high values and risky text layers, not on small clean bills", () => {
    expect(needsSecondReading(read("999.99"), 0)).toBe(false);
    expect(needsSecondReading(read("1000.00"), 0)).toBe(true);
    expect(needsSecondReading(read("5.00"), 1)).toBe(true);
  });
  it("sends a disagreement to review and leaves agreement alone", () => {
    expect(crossChecked(read("1234.56"), "Total EUR 1.234,56").lowConfidence).toEqual([]);
    const off = crossChecked(read("1234.56"), "Total EUR 1.284,56");
    expect(off.lowConfidence).toContain("total");
    expect(off.total).toBe("1234.56");
  });
});

describe("invariants", () => {
  it("flags a period that runs backwards and a rate that is upside down", () => {
    const inv = bill();
    const bad = { ...inv, currency: "EUR", fxCharged: { from: "USD", amount: "100.00", rate: "9.2" }, lineItems: [{ ...inv.lineItems[0], description: "Hosting 2026-03-31 to 2026-03-01" }] };
    expect(invariantFindings(bad).map((f) => f.id).join(" ")).toMatch(/period-inverted.*fx-corridor/);
    expect(invariantFindings({ ...bad, fxCharged: { from: "USD", amount: "100.00", rate: "0.92" }, lineItems: inv.lineItems })).toEqual([]);
    expect(fxCorridor("XXX", "EUR")).toBeNull();
  });
});

describe("closure before clean", () => {
  it("blocks on a statement that is one cent out", () => {
    const inv = bill();
    const s: Statement = { id: "s", vendorId: inv.vendorId, label: "March", currency: inv.currency, opening: "0.00", closing: "10.01", lines: [{ id: "l", date: inv.date, kind: "charge", amount: "10.00", }] as unknown as Statement["lines"] };
    expect(closureBlocks({ invoices: [inv], credits: [] }, inv, [s])).toHaveLength(1);
    expect(closureBlocks({ invoices: [inv], credits: [] }, inv, [{ ...s, closing: "10.00" }])).toEqual([]);
  });
  it("blocks on a linked credit note nobody has confirmed", () => {
    const inv = bill();
    const credit: Invoice = { ...inv, id: "cn", number: "CN-1", isCredit: true, total: "5.00" };
    expect(closureBlocks({ invoices: [inv, credit], credits: [{ id: "c", creditId: "cn", relatedInvoiceId: inv.id, events: [] }] }, inv)[0]).toContain("CN-1");
  });
});

describe("evaluation guards", () => {
  const f = (id: string, text: string) => ({ id, input: { kind: "text", text } }) as Fixture;
  it("keeps one layout on one side of the split", () => {
    const a = f("a", "Acme BV\nWidget 1 x 10.00 = 10.00\nTotal: 10.00"), b = f("b", "Other Co\nGadget 3 x 7.50 = 22.50\nTotal: 22.50");
    expect(templateOf(a.input.text)).toBe(templateOf(b.input.text));
    const split = templateSplit([a, b]);
    expect([split.dev.length, split.heldOut.length].sort()).toEqual([0, 2]);
  });
  it("reports what differs between two readings", () => {
    const run = { id: "a", vendor: "A", date: "", currency: "EUR", lines: [1], tax: 0, total: 1, reconciles: "ok", findings: [] } as unknown as Run;
    expect(shadowDiff([run], [run])).toEqual([]);
    expect(shadowDiff([run], [{ ...run, total: 2 }])).toEqual([{ id: "a", field: "total", before: "1", after: "2" }]);
  });
});
