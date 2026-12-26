import { describe, expect, it } from "vitest";
import { addsUp } from "./adds-up";
import { changedAt, groupsOfFour } from "./changed-chars";
import { checkedLine } from "./checked-line";
import { createSampleState } from "./data/seed";
import { auditAll } from "./data/selectors";
import { fmtDate, humanDates } from "./format";
import { checkPayeeDrift } from "./ap/payee-drift";
import { historyNote } from "./history-note";
import { backSince, nextVisit, sinceLine } from "./since-visit";
import { baselinePolicy } from "./credits";
import { ROUTES } from "./nav";
import { readFileSync } from "node:fs";
import type { Invoice, RecoveryRecord } from "./types";

const bill = (over: Partial<Invoice> = {}): Invoice => ({ id: "a", vendorId: "v", vendorName: "Acme", number: "1", date: "2026-03-01", dueDate: "2026-03-15", currency: "EUR", subtotal: "100.00", discounts: "0.00", fees: "0.00", taxAmount: "21.00", total: "121.00", paymentStatus: "unpaid", createdAt: 1, lineItems: [{ id: "l", description: "Work", quantity: "2", unitPrice: "50.00", total: "100.00", kind: "item" }], ...over }) as Invoice;

describe("changed account characters", () => {
  it("marks a swap in the middle that a first-and-last-four mask would hide", () => {
    expect([...changedAt("NL91ABNA0417164300", "NL91ABNA9417164300")]).toEqual([8]);
    expect(groupsOfFour("NL91 ABNA04").map((g) => [g.from, g.text])).toEqual([[0, "NL91"], [4, "ABNA"], [8, "04"]]);
  });
});

describe("a changed account that also fails its check digits", () => {
  it("still shows which characters changed, though both ends look the same", () => {
    const inv = bill({ payDetails: { iban: "NL91ABNA9417164300" } });
    const r = checkPayeeDrift(inv, { iban: "NL91ABNA0417164300", confirmedOn: "2026-01-01" });
    expect(r.diffs.map((d) => d.full?.actual)).toContain("NL91ABNA9417164300");
    expect(r.diffs).toHaveLength(2);
  });
});

describe("adds up", () => {
  it("speaks only when every figure meets to the cent", () => {
    expect(addsUp(bill())).toBe("Lines and tax add up to the total, to the cent.");
    expect(addsUp(bill({ total: "121.01" }))).toBeNull();
    expect(addsUp(bill({ lineItems: [{ id: "l", description: "Work", quantity: "2", unitPrice: "49.00", total: "100.00", kind: "item" }] }))).toBeNull();
    expect(addsUp(bill({ lineItems: [] }))).toBeNull();
    expect(addsUp(bill({ total: "100.00", subtotal: "100.00" }))).toBe("Lines add up to the total, to the cent. Tax is included in the prices.");
  });
});

describe("what was checked", () => {
  it("names what had nothing to compare with", () => {
    const state = { ...createSampleState("clean"), contractRates: [] };
    const vendors = state.vendors.map((v) => ({ ...v, expectedAmount: undefined, contract: undefined }));
    const s = { ...state, vendors };
    const line = checkedLine(s.invoices, auditAll(s), s)!;
    expect(line).toContain("Checked:");
    expect(line).toContain("agreed rates (none saved)");
  });
  it("says nothing when there is no bill", () => expect(checkedLine([], {}, createSampleState("clean"))).toBeNull());
});

describe("what was left out", () => {
  it("counts voided and left-out bills", () => {
    const inv = bill({ id: "now", date: "2026-05-01" });
    const all = [inv, bill({ id: "a" }), bill({ id: "b", number: "2", voided: { on: "2026-03-02" } } as Partial<Invoice>), bill({ id: "c", number: "3", excludeFromHistory: true })];
    expect(historyNote(inv, all, baselinePolicy({ invoices: all, credits: [], decisions: {} }), 1)).toBe("Compared with 1 earlier bill; 2 left out: 1 voided, 1 left out by you.");
    expect(historyNote(inv, [inv], baselinePolicy({ invoices: [inv], credits: [], decisions: {} }), 0)).toBeNull();
  });
});

describe("since the last visit", () => {
  const now = Date.parse("2026-12-25T12:00:00Z"), day = 86_400_000;
  const rec = (at: number, over: Partial<RecoveryRecord> = {}) => ({ id: "r", vendorId: "v", vendorName: "Acme", title: "x", amount: "50.00", currency: "EUR", status: "recovered", notes: "", createdAt: "2026-12-01", updatedAt: "2026-12-01", recoveredAmount: "42.00", events: [{ id: "e", at: new Date(at).toISOString(), kind: "received", text: "", amount: "42.00" }], ...over }) as RecoveryRecord;
  it("keeps one visit together and starts another after a gap", () => {
    expect(nextVisit(null, now)).toEqual({ prev: null, last: now });
    expect(nextVisit(JSON.stringify({ prev: 1, last: now - 60_000 }), now).prev).toBe(1);
    expect(nextVisit(JSON.stringify({ prev: 1, last: now - day }), now).prev).toBe(now - day);
    expect(nextVisit("not json", now).prev).toBeNull();
  });
  it("is shown only when money really came back after that", () => {
    expect(sinceLine([rec(now - day)], now - 3 * day, now)).toMatch(/^€42\.00 came back since Tuesday\.$/);
    expect(sinceLine([rec(now - 5 * day)], now - 3 * day, now)).toBeNull();
    expect(sinceLine([rec(now - day)], null, now)).toBeNull();
    expect(backSince([rec(now - day, { recoveredAmount: "0.00", status: "disputed" })], now - 3 * day)).toEqual([]);
  });
});

describe("one voice", () => {
  it("writes dates in sentences like everywhere else, and leaves references alone", () => {
    expect(humanDates("Dated 2026-03-01.")).toBe(`Dated ${fmtDate("2026-03-01")}.`);
    expect(humanDates("Ref INV-2026-03-01 and 2026-03-01.pdf")).toBe("Ref INV-2026-03-01 and 2026-03-01.pdf");
  });
  it("titles each menu screen with its one name", () => {
    for (const r of ROUTES.filter((x) => !["help"].includes(x.id))) {
      const page = readFileSync(`src/app${r.href}/page.tsx`, "utf8");
      expect(page.match(/title: "([^"]+)"/)?.[1], r.href).toBe(r.label);
    }
  });
});
