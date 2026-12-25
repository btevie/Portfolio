import { describe, expect, it } from "vitest";
import type { Invoice } from "../../types";
import { disguisedSame } from "../../econ/line-match";
import { auditInvoice } from "../engine";
import { DEFAULT_CONFIG } from "../types";
import { findDuplicatePayments } from "../../payments/match";

let n = 0;
/** A bill from [description, amount] lines. */
function bill(number: string, date: string, lines: [string, string][], extra: Partial<Invoice> = {}): Invoice {
  const id = `b${++n}`;
  const total = lines.reduce((s, [, v]) => s + Math.round(Number(v) * 100), 0) / 100;
  return {
    id, vendorId: "v", vendorName: "Acme", number, date, dueDate: date, currency: "EUR",
    lineItems: lines.map(([description, v], i) => ({ id: `${id}l${i}`, description, quantity: "1", unitPrice: v, total: v, kind: "item" as const })),
    subtotal: total.toFixed(2), discounts: "0.00", fees: "0.00", taxAmount: "0.00", total: total.toFixed(2),
    paymentStatus: "unpaid", source: "upload", createdAt: n, ...extra,
  };
}
const run = (inv: Invoice, earlier: Invoice[]) => auditInvoice(inv, { today: "2026-12-01", invoices: [...earlier, inv], contractRates: [], config: DEFAULT_CONFIG }).findings.filter((f) => /^[^:]+:duplicate_/.test(f.id));
const keys = (inv: Invoice, earlier: Invoice[]) => run(inv, earlier).map((f) => f.id.split(":")[2]);
const has = (inv: Invoice, earlier: Invoice[], prefix: string) => keys(inv, earlier).some((k) => k.startsWith(prefix));

describe("hidden repeats are found", () => {
  it("a dated line billed again inside a different bill", () => {
    const a = bill("A-1001", "2026-02-15", [["Server migration 14-02-2026", "480.00"]]);
    const b = bill("A-1044", "2026-06-20", [["Server migration 14-02-2026", "480.00"], ["New firewall", "900.00"]]);
    const f = run(b, [a]).find((x) => x.id.includes(":rebilled-"));
    expect(f?.amountAtRisk).toBe("480.00");
  });
  it("an earlier bill number charged again as a line", () => {
    const a = bill("F-20010", "2026-01-10", [["Consulting", "412.35"]], { paymentStatus: "paid" });
    const b = bill("F-20388", "2026-05-10", [["Support", "90.00"], ["Invoice F-20010", "412.35"]]);
    expect(has(b, [a], "carried-")).toBe(true);
  });
  it("two earlier bills re-billed as one lump", () => {
    const a = bill("1001", "2026-03-01", [["Visit", "120.00"]]), c = bill("1002", "2026-03-20", [["Visit two", "135.00"]]);
    expect(has(bill("1009", "2026-04-20", [["Outstanding work", "255.00"]]), [a, c], "lump-")).toBe(true);
  });
  it("a whole earlier bill folded into a bigger one", () => {
    const a = bill("77001", "2026-03-01", [["Oak table", "300.00"], ["Oak bench", "150.00"]]);
    const b = bill("77090", "2026-03-30", [["Oak table", "300.00"], ["Oak bench", "150.00"], ["Lamp", "40.00"]]);
    expect(has(b, [a], "folded-")).toBe(true);
  });
  it("the same charge with and without tax", () => {
    const a = bill("A100", "2026-03-01", [["Audit work", "1000.00"]]);
    const b = bill("B555", "2026-03-09", [["Audit work", "1000.00"]], { taxAmount: "210.00", total: "1210.00" });
    expect(has(b, [a], "taxtwin-")).toBe(true);
  });
  it("a number written another way", () => {
    const a = bill("INV-2026-0042", "2026-03-01", [["Cleaning", "99.00"]]);
    expect(has(bill("2026-42", "2026-04-20", [["Cleaning services", "99.00"]]), [a], "digits-")).toBe(true);
  });
  it("a deposit not taken off the final bill", () => {
    const a = bill("9001", "2026-01-05", [["Deposit kitchen", "600.00"]]);
    expect(has(bill("9044", "2026-03-05", [["Kitchen, final invoice", "2000.00"]]), [a], "deposit-")).toBe(true);
  });
  it("a second line a cent apart", () => {
    expect(has(bill("5", "2026-03-01", [["Delivery Rotterdam", "75.00"], ["Delivery Rotterdam", "75.01"]]), [], "penny-")).toBe(true);
  });
  it("an identical resend weeks later", () => {
    const a = bill("3001", "2026-03-01", [["Office chair assembly", "220.00"]]);
    expect(has(bill("3001", "2026-03-21", [["Office chair assembly", "220.00"]]), [a], "resent-")).toBe(true);
  });
  it("the same supplier with a look-alike name", () => {
    const a = bill("4410", "2026-03-01", [["Toner", "80.00"]], { vendorId: "w", vendorName: "Acme N.V." });
    expect(has(bill("4410", "2026-03-04", [["Toner", "80.00"]]), [a], "twin-vendor-")).toBe(true);
  });
});

describe("ordinary billing stays quiet", () => {
  it("a monthly subscription", () => {
    const months = ["2026-01-01", "2026-02-01", "2026-03-01", "2026-04-01"].map((d, i) => bill(`S-${100 + i}`, d, [["Hosting plan", "25.00"]]));
    expect(keys(months[3], months.slice(0, 3))).toEqual([]);
  });
  it("instalments that carry the same order number", () => {
    const a = bill("1", "2026-01-01", [["Order 55821 instalment 1 of 3", "100.00"]]);
    expect(keys(bill("2", "2026-02-01", [["Order 55821 instalment 2 of 3", "100.00"]]), [a])).toEqual([]);
  });
  it("a credit note is not a charge", () => {
    const credit = bill("5", "2026-03-01", [["Return", "100.00"]], { isCredit: true });
    expect(keys(bill("5", "2026-03-02", [["Return", "100.00"]]), [credit])).toEqual([]);
  });
  it("numbers that only look alike once separators go", () => {
    const a = bill("12-3", "2026-03-01", [["Paint", "80.00"]]);
    expect(has(bill("1-23", "2026-03-02", [["Brushes", "80.00"]]), [a], "exact-")).toBe(false);
  });
  it("cleaning in two different weeks", () => {
    const a = bill("60011", "2026-03-01", [["Cleaning week 22", "400.00"]]);
    expect(has(bill("60012", "2026-03-08", [["Cleaning week 23", "420.00"]]), [a], "fuzzy-")).toBe(false);
  });
  it("a sequence rolling over", () => {
    const a = bill("1000", "2026-03-01", [["Paint", "80.00"]]);
    expect(has(bill("10000", "2026-03-02", [["Brushes", "80.00"]]), [a], "typo-")).toBe(false);
  });
  it("a line that was reversed on the same bill", () => {
    expect(keys(bill("8", "2026-03-01", [["Parking", "100.00"], ["Parking", "100.00"], ["Parking", "-100.00"]]), [])).toEqual([]);
  });
});

describe("the remaining checks", () => {
  it("one payment reference on two bill numbers", () => {
    const pay = { payDetails: { reference: "RF18539007547034" } };
    const a = bill("801", "2026-03-01", [["Gutter repair", "640.00"]], pay);
    expect(has(bill("932", "2026-03-23", [["Roof works", "640.00"]], pay), [a], "reference-")).toBe(true);
  });
  it("a period billed again by a utility that prints it at the top", () => {
    const p = (from: string, to: string) => ({ readNotes: [`Billing period read from the bill: ${from} to ${to}.`] });
    const a = bill("e1", "2026-02-01", [["Electricity", "60.00"]], p("2026-01-01", "2026-01-31"));
    const b = bill("e2", "2026-03-01", [["Electricity", "61.00"]], p("2026-02-01", "2026-02-28"));
    expect(has(bill("e3", "2026-04-02", [["Electricity", "64.00"]], p("2026-02-15", "2026-03-31")), [a, b], "period-")).toBe(true);
  });
  it("a fee billed as a line and again in the summary", () => {
    const b = bill("f1", "2026-03-01", [["Sofa", "500.00"], ["Delivery fee", "25.00"]], { fees: "25.00", total: "550.00" });
    expect(has(b, [], "fee-twice-")).toBe(true);
  });
  it("a second payment for a slightly different amount", () => {
    const inv = bill("H-9001", "2026-03-01", [["Work", "900.00"]]);
    const tx = (amount: string, line: number) => ({ date: "2026-03-10", description: "Acme invoice H-9001", amount, line });
    expect(findDuplicatePayments([tx("900.00", 1), tx("915.00", 2)], [inv])[0]?.refundable.toString()).toBe("915");
    expect(findDuplicatePayments([tx("450.00", 1), { ...tx("450.00", 2), date: "2026-04-10" }], [bill("H-9002", "2026-03-01", [["Work", "900.00"]])])).toEqual([]);
  });
});

describe("look-alike names for different work", () => {
  it("onboarding is not offboarding", () => {
    expect(disguisedSame("Onboarding training session", "Offboarding training session")).toBe(false);
    expect(disguisedSame("Cleaning north building", "Cleaning south building")).toBe(false);
  });
});

describe("limits", () => {
  it("still finds a dated charge when more than sixty bills came in between", () => {
    const first = bill("A-1", "2026-01-05", [["Crane hire 04-01-2026", "480.00"]]);
    const between = Array.from({ length: 90 }, (_, i) => bill(`B-${1000 + i}`, "2026-02-01", [[`Part ${i}`, `${10 + i}.00`]]));
    expect(has(bill("C-9", "2026-06-01", [["Crane hire 04-01-2026", "480.00"]]), [first, ...between], "rebilled-")).toBe(true);
  });
  it("leaves a contract date printed on every bill alone", () => {
    const months = ["2026-01-01", "2026-02-01", "2026-03-01", "2026-04-01"].map((d, i) => bill(`S-${200 + i}`, d, [["Support contract 12-03-2024", "90.00"]]));
    expect(has(months[3], months.slice(0, 3), "rebilled-")).toBe(false);
  });
});
