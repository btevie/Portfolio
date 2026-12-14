import { describe, expect, it } from "vitest";
import { contractCountdowns, findContractEnd, parseWrittenDate } from "./contract-end";
import { splitEvenly, splitMessage, whatsappLink } from "./split";
import { savingsHeadline } from "./savings-card";
import type { Invoice, Vendor } from "./types";

describe("contract end date", () => {
  it("reads Dutch and English labelled dates", () => {
    expect(findContractEnd("Einddatum contract: 15-12-2026")).toBe("2026-12-15");
    expect(findContractEnd("Uw contract loopt af op 15 december 2026.")).toBe("2026-12-15");
    expect(findContractEnd("Looptijd tot 01/03/27")).toBe("2027-03-01");
    expect(findContractEnd("Contract ends on 2027-01-31")).toBe("2027-01-31");
  });
  it("ignores unlabelled and impossible dates", () => {
    expect(findContractEnd("Factuurdatum 15-12-2026")).toBeUndefined();
    expect(findContractEnd("Einddatum contract: 31-02-2026")).toBeUndefined();
    expect(parseWrittenDate("13-13-2026")).toBeNull();
  });
  const v = (end: string, noticeDays?: number): Vendor => ({ id: "v", name: "Ziggo", category: "Telecom", billing: "fixed", monitoring: { enabled: true, notify: true }, contract: { renewalDate: end, ...(noticeDays !== undefined ? { noticeDays } : {}) } });
  const now = Date.UTC(2026, 10, 7); // 7 Nov 2026
  it("counts down to the cancel-by date with a one-month default notice", () => {
    const [c] = contractCountdowns([v("2026-12-15")], now);
    expect(c.daysLeft).toBe(38);
    expect(c.cancelBy).toBe("2026-11-15");
    expect(c.message).toMatch(/ends in 38 days.*Cancel before 2026-11-15/);
    expect(c.urgent).toBe(true);
  });
  it("says so when the notice date has passed, and skips far or past contracts", () => {
    expect(contractCountdowns([v("2026-11-20")], now)[0].message).toMatch(/has passed/);
    expect(contractCountdowns([v("2028-01-01"), v("2026-01-01")], now)).toEqual([]);
  });
});

describe("split bill", () => {
  it("shares add up to the cent", () => {
    const s = splitEvenly("100.00", ["A", "B", "C"]);
    expect(s.map((x) => x.amount)).toEqual(["33.34", "33.33", "33.33"]);
    expect(s.reduce((t, x) => t + Number(x.amount) * 100, 0)).toBe(10000);
  });
  it("refuses a bad total or nobody to split with", () => { expect(splitEvenly("abc", ["A"])).toEqual([]); expect(splitEvenly("10", [])).toEqual([]); });
  const inv = { vendorName: "Eneco", number: "E-1", currency: "EUR", total: "82.00", lineItems: [{ id: "l", description: "Stroom", quantity: "1", unitPrice: "82.00", total: "82.00", kind: "item" }] } as unknown as Invoice;
  it("writes a message and a WhatsApp link, and only claims a check when it was made", () => {
    const t = splitMessage(inv, splitEvenly("82.00", ["Ik", "Sam"]), { checked: true, mine: "Sam" });
    expect(t).toMatch(/Sam: .*41.*\(your share\)/);
    expect(t).toMatch(/Checked with Overbill/);
    expect(splitMessage(inv, [], { checked: false })).toMatch(/Not yet checked/);
    expect(whatsappLink("a b")).toBe("https://wa.me/?text=a%20b");
  });
});

describe("savings card", () => {
  it("shows amounts and counts only, never names", () => {
    const r = savingsHeadline({ currency: "EUR", recovered: "142.50", flagged: "0", billsChecked: 14, casesRecovered: 2 });
    expect(r.headline).toMatch(/142[.,]50/);
    expect(r.sub).toMatch(/14 bills.*locally/);
    expect(r.empty).toBe(false);
  });
  it("falls back to flagged money and is empty with nothing to show", () => {
    expect(savingsHeadline({ currency: "EUR", recovered: "0", flagged: "30", billsChecked: 1, casesRecovered: 0 }).headline).toMatch(/caught/);
    expect(savingsHeadline({ currency: "EUR", recovered: "0", flagged: "0", billsChecked: 5, casesRecovered: 0 }).empty).toBe(true);
  });
});

