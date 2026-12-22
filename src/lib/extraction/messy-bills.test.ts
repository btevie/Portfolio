import { describe, expect, it } from "vitest";
import { parseText } from "./parsers";
import { reconcile } from "./reconcile";

/** Synthetic bills that the text reader once misread. */
const read = (t: string) => parseText(t, "EUR", "text");
const totals = (t: string) => read(t).lines.map((l) => Number(l.total));

describe("messy bills", () => {
  it("takes an advance already paid off the total instead of charging it", () => {
    const e = read("Vattenfall\nFactuurnummer 77812\nFactuurdatum 3 maart 2026\nStroom 312 kWh 0,28 87,36\nVaste leveringskosten 12,50\nTotaal excl. BTW 99,86\nBTW 21% 20,97\nTotaal incl. BTW 120,83\nReeds betaald voorschot -100,00\nTe betalen 20,83");
    expect(e.lines.map((l) => Number(l.total))).toEqual([87.36, 12.5]);
    expect(e.discounts).toBe("100.00");
    expect(e.total).toBe("20.83");
    expect(reconcile(e).status).toBe("ok");
  });
  it("does not charge a previous balance that was paid", () => {
    const t = "City Fibre Ltd\nInvoice CF-9\n5 May 2026\nPrevious balance 40.00\nPayment received -40.00\nBroadband 30.00\nRouter rental 5.00\nVAT 20% 7.00\nTotal due £42.00";
    expect(totals(t)).toEqual([30, 5]);
    expect(reconcile(read(t)).status).toBe("ok");
  });
  it("records only this bill's charges when the total includes an earlier balance, and says so", () => {
    const t = "City Fibre Ltd\nInvoice CF-10\nPrevious balance 40.00\nBroadband 30.00\nTotal due £70.00";
    expect(totals(t)).toEqual([30]);
    expect(read(t).total).toBe("30.00");
    expect(read(t).notes?.join(" ")).toContain("asks for 70.00");
  });
  it("keeps a voorschot that is the charge itself", () => {
    expect(totals("Energie BV\nVoorschot januari 150,00\nTe betalen 150,00")).toEqual([150]);
  });
  it("does not count 'amount paid' on a receipt as a second charge", () => {
    expect(totals("Bean There\nCoffee 3.50\nTotal 3.50\nAmount paid 3.50")).toEqual([3.5]);
  });
  it("treats a negative line as money off, and a spaced dash as punctuation", () => {
    const e = read("Parts Depot\nWidget - 25.00\nLoyalty credit -5.00\nTotal 20.00");
    expect(e.lines.map((l) => Number(l.total))).toEqual([25]);
    expect(Number(e.discounts)).toBe(5);
  });
  it("adds several discounts together", () => {
    expect(Number(read("Parts Depot\nWidget 100.00\nDiscount 10.00\nCoupon 5.00\nTotal 85.00").discounts)).toBe(15);
  });
  it("reads a description spread over lines", () => {
    const e = read("Orbit Software Inc\nInvoice 5531\nDescription Qty Rate Amount\nEnterprise licence\n(annual, 1 Apr - 31 Mar)\n10 120.00 1,200.00\nPriority support\n1 300.00 300.00\nTotal USD 1,500.00");
    expect(e.lines.map((l) => l.description)).toEqual(["Enterprise licence (annual, 1 Apr - 31 Mar)", "Priority support"]);
    expect(e.lines.map((l) => Number(l.total))).toEqual([1200, 300]);
  });
  it("reads French and Spanish invoice numbers and subtotals", () => {
    expect(read("Boulangerie Martin SARL\nFacture n° F-2026-18\nLivraison pain 45,00\nTotal HT 45,00\nTotal TTC 45,00 €").number).toBe("F-2026-18");
    const es = "Limpiezas Sol S.L.\nFactura 2026/88\nLimpieza oficina 200,00\nBase imponible 200,00\nIVA 21% 42,00\nTotal 242,00 EUR";
    expect(read(es).number).toBe("2026/88");
    expect(totals(es)).toEqual([200]);
  });
});
