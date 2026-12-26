import { describe, expect, it } from "vitest";
import { applyHold } from "@/lib/audit/reconcile-gate";
import { createSeedState } from "@/lib/data/seed";
import { extractInvoice } from "@/lib/extraction";
import { buildOrigin } from "@/lib/extraction/origin";
import { exportJson } from "@/lib/filtered-export";
import type { Invoice } from "@/lib/types";
import { rateCreep } from "./changepoint";
import { linkRecords, linkScore, regionOf } from "./linkage";
import { amountRanges, tokenSpan, totalRange } from "./ocrInterval";
import { MAX_FIGURES, solveSignFlips } from "./signFlips";

const B = BigInt;
const fig = (...amounts: number[]) => amounts.map((a, i) => ({ id: `${i}`, label: `l${i}`, amountMinor: B(a) }));
const bill = (over: Partial<Invoice> = {}): Invoice => ({
  id: "i", vendorId: "v", vendorName: "V", number: "1", date: "2026-01-01", dueDate: "2026-02-01", currency: "EUR", source: "upload", extraction: "ocr",
  lineItems: [{ id: "a", description: "Service", quantity: "1", unitPrice: "20.00", total: "20.00", kind: "item" }, { id: "b", description: "Loyalty credit", quantity: "1", unitPrice: "1.50", total: "1.50", kind: "item" }],
  subtotal: "21.50", discounts: "0", fees: "0", taxAmount: "0", total: "18.50", paymentStatus: "unpaid", createdAt: 0, ...over,
} as Invoice);

describe("sign flips", () => {
  it("returns every smallest set, and only those", () => {
    // gap −400: flip 200, or 150+50
    const r = solveSignFlips(fig(1000, 200, 150, 50), B(-400));
    expect(r.proposals.map((p) => p.ids)).toEqual([["1"]]);
    expect(solveSignFlips(fig(1000, 150, 50), B(-400)).proposals.map((p) => p.ids)).toEqual([["1", "2"]]);
    expect(solveSignFlips(fig(200, 200), B(-400)).proposals).toHaveLength(2);
  });
  it("finds a figure that was read negative", () => expect(solveSignFlips(fig(1000, -250), B(500)).proposals[0].ids).toEqual(["1"]));
  it("finds six flips among many lines, and says when it stopped short", () => {
    const amounts = [...Array(60).fill(0).map((_, i) => 100_000 + i), 1, 2, 4, 8, 16, 32];
    const r = solveSignFlips(fig(...amounts), B(-126));
    expect(r.proposals.map((p) => p.ids)).toEqual([["60", "61", "62", "63", "64", "65"]]);
    expect(solveSignFlips(fig(...Array(20).fill(5)), B(-2000)).limit).toBe("more_flips");
  });
  it("says nothing for an odd or zero gap, and says when it gave up", () => {
    expect(solveSignFlips(fig(100), B(-201)).proposals).toEqual([]);
    expect(solveSignFlips(fig(100), B(0)).proposals).toEqual([]);
    expect(solveSignFlips(fig(...Array(MAX_FIGURES + 1).fill(1)), B(-2)).limit).toBe("too_many_figures");
  });
  it("appears on the held bill as a proposal and changes nothing", () => {
    const inv = bill(), before = JSON.stringify(inv);
    const [note] = applyHold(inv, []);
    expect(note.evidence.join(" ")).toContain('Needs review: it would add up to the cent if the sign of line 2 "Loyalty credit" were flipped.');
    expect(note.amountAtRisk).toBe("0.00");
    expect(JSON.stringify(inv)).toBe(before);
  });
});

describe("rate creep", () => {
  const series = (...rates: number[]) => rates.map((rateMicro, i) => ({ date: `2026-${String(i + 1).padStart(2, "0")}-01`, rateMicro }));
  it("flags small rises that add up", () => {
    const r = rateCreep(series(1000000, 1000000, 1000000, 1020000, 1040000, 1060000, 1080000))!;
    expect(r.everyStepSmall).toBe(true);
    expect(r.signals.map((s) => s.detector)).toEqual(["cusum", "page_hinkley"]);
    expect(r.riseBp).toBe(800);
  });
  it("stays quiet on flat or noisy rates and on short histories", () => {
    expect(rateCreep(series(1000, 1000, 1000, 1000, 1000, 1000))!.signals).toEqual([]);
    expect(rateCreep(series(100000, 100400, 99600, 100300, 99700, 100200))!.signals).toEqual([]);
    expect(rateCreep(series(1000, 1100, 1200))).toBeNull();
  });
});

describe("linkage", () => {
  const a = { id: "bill", code: "99213", date: "2026-03-01", amountMinor: 18500, text: "office visit" };
  it("splits pairs into match, review and non-match", () => {
    expect(regionOf(linkScore(a, { ...a, id: "eob" }))).toBe("match");
    expect(regionOf(linkScore(a, { ...a, id: "eob", amountMinor: 9000, text: "lab panel" }))).toBe("review");
    expect(regionOf(linkScore(a, { id: "x", code: "80053", date: "2026-07-01", amountMinor: 1, text: "lab panel" }))).toBe("non_match");
  });
  it("uses a record once and does not pick between equals", () => {
    const links = linkRecords([a], [{ ...a, id: "e1" }, { ...a, id: "e2" }]);
    expect(links).toHaveLength(1);
    expect(links[0].region).toBe("review");
  });
});

describe("look-alike spans", () => {
  it("gives the lowest and highest reading", () => {
    expect(tokenSpan("18.5O", "EUR")).toMatchObject({ lowMinor: B(1850), highMinor: B(1858) });
    expect(tokenSpan("1l.OO", "EUR")).toMatchObject({ lowMinor: B(1100), highMinor: B(1788) });
    expect(tokenSpan("1.2OO,00", "EUR")!.lowMinor).toBe(B(120000));
    expect(tokenSpan("18.50", "EUR")).toBeNull();
    expect(tokenSpan("OO.OO", "EUR")).toBeNull();
  });
  it("fires on a bill read from real text, in the bill total and the JSON export", async () => {
    const raw = "ACME BV\nInvoice number: A-1\nInvoice date: 2026-01-05\nDue date: 2026-02-05\nService 1 18.50 18.50\nTotal EUR 18.5O\n";
    const read = await extractInvoice({ kind: "text", text: raw } as never, { defaultCurrency: "EUR" } as never);
    const origin = buildOrigin(read, "a.txt");
    const line = { id: "a", description: "Service", quantity: "1", unitPrice: "18.50", total: "18.50", kind: "item" as const };
    const inv = bill({ origin, lineItems: [line], uncertainFields: ["total"], unconfirmedFields: ["total"] });
    expect(totalRange(inv)).toMatchObject({ low: "18.50", high: "18.58" });
    const out = JSON.parse(exportJson({ ...createSeedState(), invoices: [inv] }, { dispute: "all" }).text);
    expect(out.amountRanges).toEqual([{ invoiceId: "i", field: "total", low: "18.50", high: "18.58" }]);
    // confirmed by the person, typed by the person, or figures signed off: no range
    expect(totalRange({ ...inv, unconfirmedFields: [] })).toBeNull();
    expect(totalRange({ ...inv, edits: { total: {} as never } })).toBeNull();
    expect(totalRange({ ...inv, figuresConfirmed: "1850:1850" })).toBeNull();
  });
  it("covers item lines, and ignores a different figure on the same line", () => {
    const origin = { file: "a", snippets: [{ field: "Line 1 as printed", text: "Service 2O.OO" }, { field: "Total as printed", text: "Total 18.50 tax 7l.00" }] };
    expect(amountRanges(bill({ origin }))).toEqual([{ field: "line 1", low: "20.00", high: "28.88", token: "2O.OO" }]);
  });
});
