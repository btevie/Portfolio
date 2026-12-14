import { describe, expect, it } from "vitest";
import { D } from "./audit/money";
import { createSeedState } from "./data/seed";
import { auditAll, nextActions, today } from "./data/selectors";
import { parseStoredState } from "./data/validate-state";
import { actions } from "./data/store";
import { GO_KEYS } from "./keys";
import { billStamps, breakdown, chipCounts, correctionDiff, detectPaste, isSnoozed, matchesChips, parseChips, receiptText, settlement, snoozeOptions, validateSnooze, winsReport, type ChipFacts } from "./polish";
import type { Invoice, RecoveryRecord } from "./types";

const inv = (o: Partial<Invoice> = {}): Invoice => ({ id: "i1", vendorId: "v1", vendorName: "Acme", number: "A-1", date: "2026-11-01", dueDate: "2026-12-20", currency: "EUR",
  lineItems: [{ id: "l1", description: "Hosting", quantity: "1", unitPrice: "100.00", total: "100.00", kind: "item" }],
  subtotal: "100.00", discounts: "0.00", fees: "10.00", taxAmount: "23.10", total: "133.10", paymentStatus: "unpaid", source: "upload", createdAt: 1, ...o });
const kase = (o: Partial<RecoveryRecord> = {}): RecoveryRecord => ({ id: "c1", vendorId: "v1", vendorName: "Acme", invoiceId: "i1", title: "t", amount: "20.00", currency: "EUR", status: "disputed", notes: "", createdAt: "2026-11-02", updatedAt: "2026-11-02", ...o });

describe("snooze", () => {
  it("offers tomorrow, the next Monday and the day before the due date", () => {
    // 2026-12-05 is a Saturday
    expect(snoozeOptions("2026-12-05", "2026-12-20").map((o) => o.until)).toEqual(["2026-12-06", "2026-12-07", "2026-12-19"]);
    expect(snoozeOptions("2026-12-07").map((o) => o.until)).toEqual(["2026-12-08", "2026-12-14"]);
    expect(snoozeOptions("2026-12-05", "2026-12-06").map((o) => o.label)).toEqual(["Tomorrow", "Next Monday"]);
  });
  it("returns on the chosen day and rejects past or far-off dates", () => {
    expect(isSnoozed({ "inv:i1": "2026-12-07" }, "inv:i1", "2026-12-06")).toBe(true);
    expect(isSnoozed({ "inv:i1": "2026-12-07" }, "inv:i1", "2026-12-07")).toBe(false);
    expect(validateSnooze("2026-12-05", "2026-12-05")).not.toBeNull();
    expect(validateSnooze("2029-01-01", "2026-12-05")).not.toBeNull();
    expect(validateSnooze("2026-12-06", "2026-12-05")).toBeNull();
  });
  it("leaves the action queue, survives a save, and can be woken", () => {
    const seed = createSeedState();
    const first = nextActions(seed, auditAll(seed)).find((a) => a.id.startsWith("inv:"))!;
    const later = `${Number(today().slice(0, 4))}-12-31` > today() ? `${today().slice(0, 4)}-12-31` : `${Number(today().slice(0, 4)) + 1}-06-30`;
    const state = { ...seed, snoozes: { [first.id]: later, "inv:gone": later } };
    expect(nextActions(state, auditAll(state)).some((a) => a.id === first.id)).toBe(false);
    expect(parseStoredState(JSON.stringify(state))!.state.snoozes).toEqual({ [first.id]: later });
    expect(actions.snooze("med:x:y", later)).not.toBeNull();
  });
});

describe("receipt, cost bar and diff", () => {
  it("stamps by case and payment state", () => {
    expect(billStamps(inv(), [], D(5))).toEqual(["OVERCHARGE FLAGGED"]);
    expect(billStamps(inv(), [kase()], D(5))).toEqual(["DISPUTED"]);
    expect(billStamps(inv({ paymentStatus: "paid" }), [kase({ status: "recovered" })], D(0))).toEqual(["SETTLED", "PAID"]);
    expect(billStamps(inv(), [], D(0))).toEqual([]);
    expect(receiptText(inv())).toContain("Hosting | 1 x");
  });
  it("splits the total without counting money twice", () => {
    const b = breakdown([inv({ paidAmount: "123.10" })], () => D(20));
    expect(b.adds).toBe(true);
    expect(b.standing.map((p) => p.amount.toFixed(2))).toEqual(["10.00", "123.10", "0.00"]);
  });
  it("shows corrections and only money actually returned", () => {
    expect(correctionDiff(inv({ edits: { "line:l1:unitPrice": { from: "120.00", to: "100.00", at: "2026-11-03" } } }))).toEqual([{ label: "Hosting, unit price", before: "120.00", after: "100.00", money: true }]);
    expect(settlement(inv(), [kase({ confirmedAmount: "20.00", status: "credit_issued" })])).toBeNull();
    expect(settlement(inv(), [kase({ recoveredAmount: "20.00", status: "recovered" })])!.adjusted.toFixed(2)).toBe("113.10");
  });
});

describe("quick chips", () => {
  const f = (o: Partial<ChipFacts> = {}, i: Partial<Invoice> = {}): ChipFacts => ({ invoice: inv(i), overdue: false, atRisk: D(0), awaiting: false, encrypted: false, ...o });
  it("combines with AND, never converts currency, and counts results", () => {
    const rows = [f({ overdue: true }), f({ overdue: true }, { medical: true }), f({}, { currency: "USD" }), f({}, { isCredit: true })];
    expect(chipCounts(rows, ["overdue"])).toMatchObject({ overdue: 2, medical: 1, over50: 2 });
    expect(matchesChips(rows[2], ["over50"])).toBe(false);
    expect(matchesChips(rows[3], [])).toBe(true);
    expect(parseChips("medical,nonsense,overdue")).toEqual(["overdue", "medical"]);
  });
});

describe("paste detection", () => {
  it("recognises bills, CSV rows and insurer statements, and ignores ordinary text", () => {
    expect(detectPaste("Invoice 12\nDue date: 2026-12-01\nTotal: €45.00")).toBe("bill");
    expect(detectPaste("date,description,amount\n2026-11-01,Hosting,45.00")).toBe("csv");
    expect(detectPaste("Explanation of Benefits\nPatient responsibility: $40.00")).toBe("eob");
    expect(detectPaste("see you at 3, bring the 12.50 you owe me")).toBeNull();
    expect(detectPaste("https://example.com/a-very-long-link")).toBeNull();
  });
});

describe("savings report and shortcuts", () => {
  it("redacts vendor names consistently", () => {
    const input = { currency: "EUR", caught: "30.00", recovered: "0.00", bills: 2, sample: false, wins: [{ vendor: "Acme", check: "Tax", amount: "20.00", currency: "EUR" }, { vendor: "Acme", check: "Dates", amount: "10.00", currency: "EUR" }] };
    expect(winsReport(input, true).text).not.toContain("Acme");
    expect(winsReport(input, true).wins.map((w) => w.vendor)).toEqual(["Vendor A", "Vendor A"]);
    expect(winsReport(input, false).text).toContain("Acme");
  });
  it("maps go-to keys to existing sections", () => {
    expect(Object.values(GO_KEYS).map((g) => g.href)).toContain("/disputes");
  });
});
