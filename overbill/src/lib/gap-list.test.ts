import { describe, expect, it } from "vitest";
import { looksMistyped } from "./audit/rules/duplicates";
import { applyEdit, balanceDue, carryEdits, validatePartial } from "./bill-ops";
import { createSeedState } from "./data/seed";
import { migrate } from "./data/snapshot";
import { parseStoredState } from "./data/validate-state";
import { evidenceBundleHtml } from "./evidence-bundle";
import { parseStatement } from "./payments/match";
import { applyEvent, caseAging, validateEvent } from "./recovery";
import { billSeries } from "./series";
import type { Invoice, RecoveryRecord } from "./types";

const base = createSeedState().invoices.find((i) => !i.isCredit)!;
const bill = (over: Partial<Invoice>): Invoice => ({ ...base, ...over });

describe("part payment", () => {
  it("leaves the exact balance and rejects the whole bill", () => {
    const i = bill({ total: "71.65", paymentStatus: "unpaid" });
    expect(balanceDue({ ...i, paidAmount: "45.01" })).toBe("26.64");
    expect(validatePartial(i, "71.65")).toBeTruthy();
    expect(validatePartial(i, "45.01")).toBeNull();
  });
});

describe("stored data", () => {
  it("drops a malformed new field but keeps the bill", () => {
    const s = createSeedState();
    s.invoices[0] = { ...s.invoices[0], paidAmount: "-3", fx: { to: "XXX1", rate: "0", date: "nope" } };
    const out = parseStoredState(JSON.stringify(s))!;
    expect(out.dropped).toBe(0);
    expect(out.state.invoices[0].paidAmount).toBeUndefined();
    expect(out.state.invoices[0].fx).toBeUndefined();
  });
  it("migration leaves older data intact", () => {
    const raw = JSON.stringify(createSeedState());
    expect(JSON.parse(migrate(raw, 1))).toEqual(JSON.parse(raw));
  });
});

describe("hand corrections", () => {
  it("remembers the original, clears the marker on revert, and carries to a re-read", () => {
    const i = bill({ total: "10.00", edits: undefined });
    const edited = applyEdit(i, "total", "12.00", "2026-12-04");
    expect(edited.edits!.total.from).toBe("10.00");
    expect(applyEdit(edited, "total", "10.00", "2026-12-04").edits).toBeUndefined();
    expect(carryEdits(edited, bill({ id: "new", total: "10.00" })).total).toBe("12.00");
  });
});

describe("cadence", () => {
  const run = (dates: string[]) => billSeries(dates.map((date, n) => bill({ id: `s${n}`, number: `N${n}`, date, medical: false, isCredit: false, extraction: undefined })))[0].cadence;
  it("names only regular patterns", () => {
    expect(run(["2026-01-01", "2026-02-01", "2026-03-01"])).toBe("monthly");
    expect(run(["2026-01-01", "2026-04-01", "2026-07-01"])).toBe("quarterly");
    expect(run(["2025-01-01", "2026-01-01"])).toBe("annual");
    expect(run(["2026-01-01", "2026-01-20", "2026-07-01"])).toBe("ad-hoc");
  });
});

describe("mistyped numbers", () => {
  it("catches re-keying but not the next number in a sequence", () => {
    expect(looksMistyped("nw1047", "1047")).toBe(true);
    expect(looksMistyped("a1o47", "a1047")).toBe(true);
    expect(looksMistyped("ab1407", "ab1047")).toBe(true);
    expect(looksMistyped("10447", "1047")).toBe(true);
    expect(looksMistyped("1047", "1048")).toBe(false);
    expect(looksMistyped("inv1012", "inv1021")).toBe(false);
  });
});

describe("counter-offers", () => {
  it("records the offer without treating it as promised", () => {
    const r: RecoveryRecord = { id: "r1", vendorId: "v", vendorName: "V", title: "t", amount: "50.00", currency: "EUR", status: "disputed", notes: "", createdAt: "2026-11-01", updatedAt: "2026-11-01" };
    const e = { kind: "counter" as const, date: "2026-11-10", amount: "20", text: "" };
    expect(validateEvent(r, e, "2026-12-04")).toBeNull();
    const next = applyEvent(r, e, "2026-11-10");
    expect(next.confirmedAmount).toBeUndefined();
    expect(caseAging(next, "2026-12-04")).toMatchObject({ milestone: "counter", daysOpen: 33, daysQuiet: 24 });
  });
});

describe("statement preset", () => {
  it("reads columns the guesser cannot", () => {
    const csv = "When,What,How much,Ccy,Ref\n2026-11-03,Northwind,-12.50,EUR,NW-1";
    const p = parseStatement(csv, { convention: "negative-out", columns: { date: "When", description: "What", amount: "How much", currency: "Ccy", reference: "Ref" } });
    expect(p.txs[0]).toMatchObject({ amount: "12.50", currency: "EUR", description: "Northwind NW-1" });
  });
});

describe("evidence summary", () => {
  it("escapes text from the bill", () => {
    const html = evidenceBundleHtml({ invoice: bill({ vendorName: "<img src=x>" }), findings: [], history: [], cases: [] });
    expect(html).not.toContain("<img src=x>");
  });
});
