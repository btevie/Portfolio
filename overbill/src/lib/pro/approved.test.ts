import { describe, expect, it } from "vitest";
import { parseStoredState } from "../data/validate-state";
import { approvedRules, matchApproved, parseApprovedCsv } from "./approved";
import { bill, line, stateWith } from "./fixtures";
import type { ApprovedDoc, Invoice } from "../types";
import { domainFindings } from "../domain";
import { DEFAULT_CONFIG, type AuditContext } from "../audit/types";

const doc = (kind: ApprovedDoc["kind"], lines: ApprovedDoc["lines"], name = "Q-77"): ApprovedDoc => ({ id: `d-${kind}`, kind, name, addedOn: "2026-11-01", lines });
const invoice = (approved: ApprovedDoc[]): Invoice => bill({
  id: "i1", currency: "EUR", approved, taxRate: "21",
  lineItems: [line("Senior consultant hours", "42", "95.00", "3990.00", { id: "a" }), line("Design workshop", "2", "800.00", "1600.00", { id: "b" }), line("Surprise setup", "1", "250.00", "250.00", { id: "c" })],
  subtotal: "5840.00", taxAmount: "1226.40", total: "7066.40",
});
const ctx = {} as AuditContext;

describe("parsing approved documents", () => {
  it("reads a quote with a header", () => {
    const r = parseApprovedCsv("Item,Qty,Rate\nSenior consultant,40,95.00\nDesign workshop,2,800", "quote");
    expect(r.lines).toEqual([{ match: "Senior consultant", quantity: "40", unitPrice: "95.00" }, { match: "Design workshop", quantity: "2", unitPrice: "800" }]);
  });
  it("reads headerless rows: item, quantity, price", () => { expect(parseApprovedCsv("Hosting, 12, 9.50", "po").lines).toEqual([{ match: "Hosting", quantity: "12", unitPrice: "9.50" }]); });
  it("adds up timesheet hours per task, and keeps only the month asked for", () => {
    const csv = "date,task,hours\n2026-11-02,Senior consultant,8\n2026-11-03,Senior consultant,7.5\n2026-10-30,Senior consultant,9\n2026-11-04,Design workshop,6";
    expect(parseApprovedCsv(csv, "timesheet", { month: "2026-11" })).toMatchObject({ lines: [{ match: "Senior consultant", quantity: "15.5" }, { match: "Design workshop", quantity: "6" }], skipped: 1 });
    expect(parseApprovedCsv(csv, "timesheet").lines[0].quantity).toBe("24.5");
  });
  it("reads a rate card with prices only, and european decimals and semicolons", () => {
    expect(parseApprovedCsv("item;rate\nSenior consultant;95,00", "rate_card").lines).toEqual([{ match: "Senior consultant", unitPrice: "95.00" }]);
  });
  it("reports what is wrong in plain words", () => {
    expect(parseApprovedCsv("", "quote").error).toMatch(/first/);
    expect(parseApprovedCsv("qty,rate\n1,2", "quote").error).toMatch(/item/);
    expect(parseApprovedCsv("item,qty\nx,many", "quote").error).toMatch(/No usable/);
    expect(parseApprovedCsv("item,rate\nx,5", "quote").error).toMatch(/no quantities/);
  });
});

describe("matching a bill with what was approved", () => {
  it("catches extra hours against a timesheet, to the cent", () => {
    const inv = invoice([doc("timesheet", [{ match: "Senior consultant", quantity: "38.5" }], "November hours")]);
    const { rows } = matchApproved(inv);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ billedQty: "42", approvedQty: "38.5", overQty: "3.5", overQtyMinor: "33250", status: "over_quantity" });
  });
  it("catches a price above the rate card", () => {
    const inv = invoice([doc("rate_card", [{ match: "Senior consultant", unitPrice: "90.00" }], "2026 rates")]);
    expect(matchApproved(inv).rows[0]).toMatchObject({ approvedQty: null, overQty: "0", overPriceMinor: "21000", status: "over_price" });
  });
  it("catches quantity and price together", () => {
    const inv = invoice([doc("quote", [{ match: "Senior consultant", quantity: "40", unitPrice: "90" }])]);
    expect(matchApproved(inv).rows[0]).toMatchObject({ overQty: "2", overQtyMinor: "19000", overPriceMinor: "21000", status: "both" });
  });
  it("billing less than approved is fine, and exactly the approved amount is fine", () => {
    expect(matchApproved(invoice([doc("quote", [{ match: "Senior consultant", quantity: "50" }])])).rows[0].status).toBe("under");
    expect(matchApproved(invoice([doc("quote", [{ match: "Senior consultant", quantity: "42", unitPrice: "95" }])])).rows[0].status).toBe("ok");
  });
  it("lists billed items that are not in a quote or PO, but not for a timesheet or rate card", () => {
    const q = matchApproved(invoice([doc("quote", [{ match: "Senior consultant", quantity: "42" }, { match: "Design workshop", quantity: "2" }])]));
    expect(q.outOfScope.map((l) => l.description)).toEqual(["Surprise setup"]);
    expect(matchApproved(invoice([doc("timesheet", [{ match: "Senior consultant", quantity: "42" }])])).outOfScope).toEqual([]);
  });
  it("several bill lines for one item are added up", () => {
    const inv = bill({ approved: [doc("timesheet", [{ match: "Consulting", quantity: "10" }])], lineItems: [line("Consulting week 1", "6", "100", "600", { id: "a" }), line("Consulting week 2", "6", "100", "600", { id: "b" })] });
    expect(matchApproved(inv).rows[0]).toMatchObject({ billedQty: "12", overQty: "2", overQtyMinor: "20000" });
  });
  it("whole-unit currencies round to whole units", () => {
    const inv = bill({ currency: "JPY", approved: [doc("po", [{ match: "License", quantity: "3" }])], lineItems: [line("License seats", "4", "333", "1332", { id: "a" })] });
    expect(matchApproved(inv).rows[0]).toMatchObject({ overQty: "1", overQtyMinor: "333" });
  });
});

describe("findings", () => {
  it("raises over-quantity, over-rate and out-of-scope findings with the money at risk", () => {
    const inv = invoice([doc("quote", [{ match: "Senior consultant", quantity: "40", unitPrice: "90" }, { match: "Design workshop", quantity: "2" }])]);
    const f = approvedRules(inv, ctx);
    expect(f.map((x) => x.id.split(":")[2]).sort()).toEqual(["pro-rate-d-quote-a", "pro-scope-c", "pro-units-d-quote-a"]);
    const units = f.find((x) => x.id.includes("pro-units"))!;
    expect(units.title).toMatch(/Billed 42, quote allows 40/);
    expect(units.amountAtRisk).toBe("229.90"); // 190.00 × 1.21
  });
  it("is silent when nothing is attached, and for credit notes", () => {
    expect(approvedRules({ ...invoice([]), approved: undefined }, ctx)).toEqual([]);
    expect(approvedRules({ ...invoice([doc("quote", [{ match: "x", quantity: "1" }])]), isCredit: true }, ctx)).toEqual([]);
  });
  it("is part of the domain checks", () => {
    const inv = invoice([doc("timesheet", [{ match: "Senior consultant", quantity: "38.5" }])]);
    const fs = domainFindings(inv, { today: "2026-12-01", invoices: [inv], contractRates: [], vendor: stateWith([]).vendors[0], config: DEFAULT_CONFIG } as AuditContext);
    expect(fs.some((f) => f.id.includes("pro-units"))).toBe(true);
  });
});

describe("saved data", () => {
  it("attached documents survive a reload, malformed ones are removed without losing the bill", () => {
    const inv = invoice([doc("quote", [{ match: "Senior consultant", quantity: "40" }])]);
    const s = stateWith([inv]);
    expect(parseStoredState(JSON.stringify(s))!.state.invoices[0].approved).toHaveLength(1);
    const bad = JSON.parse(JSON.stringify(s)); bad.invoices[0].approved[0].lines[0].quantity = "lots";
    const back = parseStoredState(JSON.stringify(bad))!.state.invoices;
    expect(back).toHaveLength(1);
    expect(back[0].approved).toBeUndefined();
  });
});

describe("leading decimal separators", () => {
  it("reads .5 and ,5 as half an hour", () => {
    expect(parseApprovedCsv("item,hours,rate\nDev,.5,100\nOps,\",5\",100", "timesheet").lines.map((l) => l.quantity)).toEqual(["0.5", "0.5"]);
  });
});

describe("delivery receipt: received vs billed quantity", () => {
  it("reads a receipt's received column and ignores any price on it", () => {
    const r = parseApprovedCsv("Item,Received,Price\nSenior consultant,40,95.00", "receipt");
    expect(r.lines).toEqual([{ match: "Senior consultant", quantity: "40" }]);
  });
  it("flags units billed beyond what arrived, priced in whole minor units", () => {
    const inv = invoice([doc("receipt", [{ match: "Senior consultant", quantity: "40" }, { match: "Design workshop", quantity: "2" }], "GR-9")]);
    const rows = matchApproved(inv).rows;
    expect(rows.find((r) => r.match === "Senior consultant")).toMatchObject({ status: "over_quantity", overQty: "2", overQtyMinor: "19000", kind: "receipt" });
    expect(rows.find((r) => r.match === "Design workshop")?.status).toBe("ok");
    const f = approvedRules(inv, ctx).filter((x) => x.id.includes("pro-units"));
    expect(f).toHaveLength(1);
    expect(f[0].title).toMatch(/only 40 received/);
  });
  it("raises nothing when what was received covers what was billed, even if part of it is still to come", () => {
    expect(approvedRules(invoice([doc("receipt", [{ match: "Senior consultant", quantity: "42" }, { match: "Design workshop", quantity: "5" }])]), ctx)).toEqual([]);
  });
  it("does not treat a receipt as the approved scope, and does not compare prices", () => {
    const f = approvedRules(invoice([doc("receipt", [{ match: "Senior consultant", quantity: "42", unitPrice: "1.00" }])]), ctx);
    expect(f.filter((x) => x.id.includes("pro-scope") || x.id.includes("pro-rate"))).toEqual([]);
  });
  it("is kept when saved data is read back", () => {
    const state = stateWith([invoice([doc("receipt", [{ match: "Senior consultant", quantity: "40" }])])]);
    const back = parseStoredState(JSON.stringify(state));
    expect(back?.state.invoices[0].approved?.[0].kind).toBe("receipt");
  });
});
