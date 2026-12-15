import { describe, expect, it } from "vitest";
import type { Invoice } from "../../types";
import { ctx, invoice, line } from "../eval/fixtures";
import { edgeFindings } from "./edge";

const hist = (n = 3) => Array.from({ length: n }, (_, i) => invoice({ id: `h${i}`, number: `H-${i}`, date: `2026-0${i + 1}-01`, dueDate: `2026-0${i + 1}-28`, createdAt: i + 1, lines: [line("Hosting plan", "1", "100.00")] }));
const now = (lines: ReturnType<typeof line>[], o: Partial<Invoice> = {}) => invoice({ id: "now", number: "N-1", date: "2026-05-01", dueDate: "2026-05-28", createdAt: 99, lines, ...o });
const run = (inv: Invoice, all: Invoice[] = hist()) => edgeFindings(inv, ctx([...all, inv]));

describe("part period billed at the full price", () => {
  it("flags 10 of 31 days charged as a whole month, with the exact formula", () => {
    const [f] = run(now([line("Hosting plan 2026-05-22 to 2026-05-31", "1", "100.00")]));
    expect(f.id).toContain("partial-period-");
    expect(f.expected).toBe("€33.33"); // 100.00 × 10/30, kinder than 10/31
    expect(f.amountAtRisk).toBe("80.67"); // (100.00 − 33.33) × 1.21
    expect(f.evidence.join(" ")).toContain("× 10/30");
  });
  it("uses the kinder of the calendar month and 30 days", () => {
    const [f] = run(now([line("Hosting plan 2026-05-22 to 2026-05-31", "1", "100.00")]));
    expect(f.explanation).toContain("33.3%");
  });
  it("stays quiet when the line is prorated, a whole cycle, or already cheaper", () => {
    expect(run(now([line("Hosting plan prorated 2026-05-22 to 2026-05-31", "1", "100.00")]))).toEqual([]);
    expect(run(now([line("Hosting plan 2026-05-01 to 2026-05-31", "1", "100.00")]))).toEqual([]);
    expect(run(now([line("Hosting plan 2026-05-22 to 2026-05-31", "1", "33.00")]))).toEqual([]);
  });
  it("needs a whole earlier cycle and ignores other currencies", () => {
    expect(run(now([line("Hosting plan 2026-05-22 to 2026-05-31", "1", "100.00")]), [])).toEqual([]);
    expect(run(now([line("Hosting plan 2026-05-22 to 2026-05-31", "1", "100.00")]), hist().map((h) => ({ ...h, currency: "USD" })))).toEqual([]);
  });
  it("does not use an earlier part period as the whole-cycle price", () => {
    const old = [...hist(2), invoice({ id: "p", number: "P-1", date: "2026-03-01", dueDate: "2026-03-28", createdAt: 5, lines: [line("Hosting plan 2026-03-22 to 2026-03-31", "1", "33.33")] })];
    const [f] = run(now([line("Hosting plan 2026-05-22 to 2026-05-31", "1", "100.00")]), old);
    expect(f.evidence.join(" ")).toContain("€100.00");
  });
  it("is deterministic", () => {
    const i = now([line("Hosting plan 2026-05-22 to 2026-05-31", "1", "100.00")]);
    expect(run(i)).toEqual(run(i));
  });
});

describe("currency conversion markup", () => {
  const usd = (o: Record<string, string>) => now([line("Licence", "1", "100.00")], { fxCharged: { from: "USD", amount: "110.00", rate: "0.9200", ...o } as Invoice["fxCharged"] });
  it("flags a rate above the reference and keeps both currencies apart", () => {
    const [f] = run(usd({ refRate: "0.9000" }), []);
    expect(f.id).toContain("fx-markup");
    expect(f.expected).toBe("€99.00"); // 110 × 0.9000
    expect(f.actual).toBe("€101.20");
    expect(f.amountAtRisk).toBe("2.20");
    expect(f.severity).toBe("medium"); // 2.22% is above 1% but not above 3%
    expect(f.evidence[0]).toContain("$110.00");
    expect(f.evidence[0]).toContain("never added");
  });
  it("is high above 3%, quiet at or under 1%, and needs a reference rate", () => {
    expect(run(usd({ refRate: "0.8800" }), [])[0].severity).toBe("high");
    expect(run(usd({ refRate: "0.9150" }), [])).toEqual([]);
    expect(run(usd({}), [])).toEqual([]);
    expect(run(usd({ refRate: "0.9500" }), [])).toEqual([]); // a better-than-reference rate is not an overcharge
  });
  it("ignores a vendor currency equal to the bill's", () => {
    expect(run(now([line("Licence", "1", "100.00")], { fxCharged: { from: "EUR", amount: "110.00", rate: "2", refRate: "1" } }), [])).toEqual([]);
  });
  it("flags a conversion fee above 2% of the net, and only the excess", () => {
    const [f] = run(now([line("Licence", "1", "100.00"), line("Currency conversion fee", "1", "5.00", { kind: "fee" })]), []);
    expect(f.id).toContain("fx-fee-");
    expect(f.amountAtRisk).toBe("3.00"); // 5.00 − 2% of 100.00
    expect(run(now([line("Licence", "1", "100.00"), line("Currency conversion fee", "1", "2.00", { kind: "fee" })]), [])).toEqual([]);
    expect(run(now([line("Licence", "1", "100.00"), line("Late fee", "1", "9.00", { kind: "fee" })]), [])).toEqual([]);
  });
  it("skips credit notes", () => {
    expect(run(now([line("Licence", "1", "100.00")], { isCredit: true, fxCharged: { from: "USD", amount: "110.00", rate: "1", refRate: "0.5" } }), [])).toEqual([]);
  });
});
