import { describe, expect, it } from "vitest";
import { auditInvoice } from "./audit/engine";
import { parseText } from "./extraction/parsers";
import { DEFAULT_CONFIG } from "./audit/types";
import { fxView } from "./fx-lock";
import type { Invoice } from "./types";

const read = (t: string) => parseText(t, "EUR");
const pages = (...p: string[]) => p.join("\n");

describe("multi-page carry-forward and repeated subtotals", () => {
  it("never records a balance brought forward as a new charge", () => {
    const e = read("City Fibre Ltd\nInvoice CF-10\nBalance Brought Forward 40.00\nBroadband 30.00\nRouter 5.00\nTotal due €75.00");
    expect(e.lines.map((l) => l.description)).toEqual(["Broadband", "Router"]);
    expect(e.total).toBe("35.00");
    expect(e.notes!.join(" ")).toContain("40.00 carried over");
  });
  it("counts a balance repeated in every page header once", () => {
    const e = read(pages(
      "City Fibre Ltd\nInvoice CF-11\nPrevious Balance 40.00\nBroadband 30.00\nPage 1 of 2",
      "City Fibre Ltd\nPrevious Balance 40.00\nRouter 5.00\nTotal due €75.00\nPage 2 of 2"));
    expect(e.lines).toHaveLength(2);
    expect(e.total).toBe("35.00");
  });
  it("leaves a settled balance and its payment out altogether", () => {
    const e = read("City Fibre Ltd\nPrevious balance 40.00\nPayments Received 40.00\nBroadband 30.00\nTotal due €30.00");
    expect(e.lines).toHaveLength(1);
    expect(e.total).toBe("30.00");
  });
  it("skips page totals and carried-forward rows", () => {
    const e = read(pages(
      "Acme BV\nWidget A 10.00\nWidget B 20.00\nPage subtotal 30.00\nTotal carried forward 30.00",
      "Brought forward 30.00\nTransport costs 5.00\nSubtotal 35.00\nTotal 35.00"));
    expect(e.lines.map((l) => l.total)).toEqual(["10.00", "20.00", "5.00"]);
    expect([e.subtotal, e.total]).toEqual(["35.00", "35.00"]);
  });
  it("does not take the last of several unlabelled page subtotals as the bill's", () => {
    const e = read(pages("Acme BV\nWidget A 10.00\nWidget B 20.00\nSubtotal 30.00", "Widget C 5.00\nSubtotal 5.00\nTotal 35.00"));
    expect(e.subtotal).toBe("35.00");
  });
  it("still shows a subtotal that is simply wrong", () => {
    expect(read("Acme BV\nWidget A 10.00\nWidget B 20.00\nSubtotal 33.00\nTotal 33.00").subtotal).toBe("33.00");
  });
  it("uses a current-charges figure when the bill has no lines", () => {
    const e = read("City Fibre Ltd\nPrevious balance 40.00\nCurrent charges 30.00\nTotal due €70.00");
    expect([e.lines.length, e.total]).toEqual([1, "30.00"]);
  });
  it("leaves balance rows out of the pipe format too", () => {
    const e = read("Vendor: Acme\nBalance brought forward | 1 | 40.00 | 40.00\nHosting | 1 | 30.00 | 30.00\nSubtotal: 70.00\nTotal: 70.00");
    expect([e.lines.length, e.subtotal, e.total]).toEqual([1, "30.00", "30.00"]);
  });
});

let n = 0;
const bill = (over: Partial<Invoice> & { line: Partial<Invoice["lineItems"][number]> }): Invoice => {
  const id = `b${++n}`, { line, ...rest } = over;
  const l = { id: `${id}-l1`, description: "Hosting", quantity: "1", unitPrice: "30.00", total: "30.00", kind: "item" as const, ...line };
  return { id, vendorId: "v", vendorName: "Acme", number: `N-${id}`, date: "2026-03-01", dueDate: "2026-03-15", currency: "EUR", lineItems: [l], subtotal: l.total, discounts: "0.00", fees: "0.00", taxAmount: "0.00", total: l.total, paymentStatus: "unpaid", source: "upload", createdAt: n, ...rest };
};
const month = (date: string, from: string, to: string, amount: string) => bill({ date, dueDate: date, line: { description: `Hosting ${from} to ${to}`, unitPrice: amount, total: amount } });
const audit = (history: Invoice[], inv: Invoice) => auditInvoice(inv, { invoices: [...history, inv], contractRates: [], vendor: undefined, today: "2026-12-01", config: DEFAULT_CONFIG });
const priceFindings = (r: ReturnType<typeof audit>) => r.findings.filter((f) => !f.informational && f.ruleId === "price_history");

describe("billing-period day counts", () => {
  const feb = (y: string, a: string) => month(`${y}-02-01`, `${y}-02-01`, `${y}-02-28`, a);
  it("does not call 31 days at the same daily rate a price rise", () => {
    const history = [feb("2024", "28.00"), feb("2025", "28.00"), feb("2026", "28.00")];
    const r = audit(history, month("2026-03-01", "2026-03-01", "2026-03-31", "31.00"));
    expect(priceFindings(r)).toEqual([]);
    expect(r.comparison.baseline).toBe("31.00");
    expect(r.comparison.periodNote).toContain("31-day");
  });
  it("keeps a flat monthly fee flat across 28 and 31 days, and flags a real rise", () => {
    const history = [feb("2024", "30.00"), feb("2025", "30.00"), feb("2026", "30.00")];
    expect(audit(history, month("2026-03-01", "2026-03-01", "2026-03-31", "30.00")).comparison.pctDiff).toBe("0.0");
    const up = audit(history, month("2026-03-01", "2026-03-01", "2026-03-31", "33.00"));
    expect(up.comparison.pctDiff).toBe("10.0");
    expect(priceFindings(up).length).toBeGreaterThan(0);
  });
  const full = () => [month("2026-06-01", "2026-06-01", "2026-06-30", "30.00"), month("2026-07-01", "2026-07-01", "2026-07-31", "30.00"), month("2026-08-01", "2026-08-01", "2026-08-31", "30.00")];
  it("reads a mid-cycle part month at the same rate as unchanged, by calendar month or by 30 days", () => {
    for (const amount of ["15.00", "14.52"]) {
      const r = audit(full(), month("2026-10-01", "2026-10-17", "2026-10-31", amount));
      expect(r.comparison.pctDiff).toBe("0.0");
      expect(priceFindings(r)).toEqual([]);
    }
  });
  it("flags a part month charged above the days used", () => {
    const r = audit(full(), month("2026-10-01", "2026-10-17", "2026-10-31", "22.00"));
    expect(Number(r.comparison.pctDiff)).toBeGreaterThan(40);
  });
  it("compares a full month with an earlier part month by the day", () => {
    const history = [...full(), month("2026-09-01", "2026-09-16", "2026-09-30", "15.00")];
    expect(audit(history, month("2026-10-01", "2026-10-01", "2026-10-31", "30.00")).comparison.pctDiff).toBe("0.0");
  });
  it("keeps the period of a bill whose dates the reader lifts out of the lines", () => {
    const e = parseText("Acme\nBilling period: 1 February 2026 - 28 February 2026\nHosting 28.00\nTotal €28.00", "EUR");
    expect(e.notes).toContain("Billing period read from the bill: 2026-02-01 to 2026-02-28.");
  });
});

describe("tax rounding and original currency", () => {
  // Three lines of 0.33 at 21%: 0.07 each is 0.21 per line, while 21% of 0.99 is 0.21; 0.35 shows the gap.
  const taxed = (lineTotal: string, count: number, taxAmount: string, total: string, currency = "EUR") => {
    const inv = bill({ currency, line: {}, taxRate: "21", taxAmount, total });
    inv.lineItems = Array.from({ length: count }, (_, i) => ({ id: `${inv.id}-${i}`, description: `Item ${String.fromCharCode(65 + i)}`, quantity: "1", unitPrice: lineTotal, total: lineTotal, kind: "item" as const }));
    inv.subtotal = (Number(lineTotal) * count).toFixed(2);
    return inv;
  };
  const taxFindings = (inv: Invoice) => audit([], inv).findings.filter((f) => f.ruleId === "tax");
  it("says nothing when tax is rounded once on the invoice", () => {
    expect(taxFindings(taxed("0.35", 10, "0.74", "4.24"))).toEqual([]);
  });
  it("tags line-by-line rounding instead of calling it an error", () => {
    const [f, ...more] = taxFindings(taxed("0.35", 10, "0.70", "4.20"));
    expect(more).toEqual([]);
    expect([f.id.split(":").pop(), f.informational, f.amountAtRisk]).toEqual(["rounding-variance", true, "0.00"]);
    expect(f.title).toBe("Tax rounded line by line");
  });
  it("tags a single cent either way", () => {
    for (const tax of ["0.73", "0.75"]) expect(taxFindings(taxed("0.35", 10, tax, (3.5 + Number(tax)).toFixed(2)))[0].title).toBe("Tax differs by one cent of rounding");
  });
  it("still reports a real tax error, in the bill's own currency", () => {
    const [f] = taxFindings(taxed("10.00", 2, "6.00", "26.00", "USD"));
    expect(f.informational).toBeUndefined();
    expect(f.actual).toContain("$6.00");
  });
  it("keeps the original currency code beside a converted figure", () => {
    const v = fxView("100.00", { to: "EUR", rate: "0.90", date: "2026-03-01" }, "2026-03-01", "USD");
    expect([v.from, v.amount, v.to, v.atBill]).toEqual(["USD", "100.00", "EUR", "90.00"]);
  });
});
