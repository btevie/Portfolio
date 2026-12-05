import { describe, expect, it } from "vitest";
import { parseStatement } from "./payments/match";
import { recurringSignals } from "./recurring-watch";
import { createSeedState } from "./data/seed";
import { atStakeByCurrency, auditAll, dashboardMetrics, openFindings } from "./data/selectors";
import type { Invoice } from "./types";

describe("bank statement with separate Debit and Credit columns", () => {
  it("reads the Credit column when the Debit column holds 0.00", () => {
    const r = parseStatement("Date,Description,Debit,Credit\n2026-11-01,Shop A,12.50,0.00\n2026-11-02,Refund B,0.00,30.00\n2026-11-04,Pay C,5.00,");
    expect(r.txs.map((t) => [t.description, t.amount])).toEqual([["Shop A", "12.50"], ["Pay C", "5.00"]]);
    expect(r.incoming.map((t) => [t.description, t.amount])).toEqual([["Refund B", "30.00"]]);
    expect(r.unreadable).toEqual([]);
  });
});

describe("overlapping-subscription detection", () => {
  const bill = (id: string, vendor: string): Invoice => {
    const seed = createSeedState().invoices[0];
    return { ...seed, id, vendorId: id, vendorName: vendor, date: "2026-11-10" };
  };
  it("matches vendors whose names contain a dot", () => {
    const s = recurringSignals([bill("a", "Monday.com"), bill("b", "Asana Inc")], "2026-11-29");
    expect(s.some((x) => x.kind === "overlap")).toBe(true);
  });
  it("does not match a keyword inside an unrelated word", () => {
    const s = recurringSignals([bill("a", "ZoomInfo"), bill("b", "Microsoft Teams")], "2026-11-29");
    expect(s.some((x) => x.kind === "overlap")).toBe(false);
  });
});

describe("dismissing a recurring fee applies everywhere, not just in one list", () => {
  it("at-stake total and open-findings list agree", () => {
    const s = createSeedState();
    const audits = auditAll(s);
    const fee = Object.values(audits).flatMap((a) => a.findings).find((f) => f.ruleId === "unexpected_fee")!;
    // A later invoice from the same vendor with the identical new-fee finding: dismissing the first must silence the repeat.
    const twin = { ...fee, id: fee.id.replace("inv-brightline-5", "inv-brightline-4") };
    const withTwin = { ...audits, "inv-brightline-4": { ...audits["inv-brightline-4"], findings: [twin] } };
    const s2 = { ...s, decisions: { [fee.id]: "dismissed" as const } };
    const list = openFindings(s2, withTwin).filter((f) => f.ruleId === "unexpected_fee");
    const stake = atStakeByCurrency(s2, withTwin).totals[0].amount;
    const stakeWithoutFees = atStakeByCurrency({ ...s2, decisions: { [fee.id]: "dismissed", [twin.id]: "dismissed" } }, withTwin).totals[0].amount;
    expect(list).toHaveLength(0);
    expect(stake.toString()).toBe(stakeWithoutFees.toString());
    expect(dashboardMetrics(s2, withTwin).needsReview.some((i) => i.id === "inv-brightline-4")).toBe(false);
  });
});

import { dueDatesCalendar } from "./calendar";
import { forecastVendorSpend, tCritical95 } from "./audit/forecasting";

describe("calendar export", () => {
  it("escapes semicolons in text values (RFC 5545)", () => {
    const inv = { ...createSeedState().invoices.find((i) => i.paymentStatus === "unpaid")!, vendorName: "A; B, C" };
    const ics = dueDatesCalendar([inv], new Set());
    expect(ics).toContain("A\\; B\\, C");
  });
});

describe("forecast interval", () => {
  it("uses the t distribution, so short histories get a wider 95% range", () => {
    expect(tCritical95(2)).toBeCloseTo(4.303, 3);
    expect(tCritical95(100)).toBe(1.96);
    const inv = (n: number, price: string) => ({ ...createSeedState().invoices[0], id: `f${n}`, date: `2026-0${n + 1}-01`, createdAt: n, lineItems: [{ ...createSeedState().invoices[0].lineItems[0], quantity: "1", unitPrice: price, total: price }] });
    const f = forecastVendorSpend([inv(1, "100.00"), inv(2, "104.00"), inv(3, "99.00"), inv(4, "103.00")])!;
    // residual std error here is ~2.5 with 2 degrees of freedom: the old 1.96 band would be about ±4.9
    expect(Number(f.ci95High) - Number(f.ci95Low)).toBeGreaterThan(25);
  });
});

import { extractIbans, paymentGuardFindings } from "./audit/payment-guard";
import { wkiStaircaseFindings } from "./audit/wki-staircase";
import { inflationIndexFindings, benchmarkRateForYear } from "./audit/inflation-index";
import { analyzeVendorForensics } from "./audit/forensics";
import { buildNegotiationPlaybook } from "./negotiation-intel";
import { DEFAULT_CONFIG } from "./audit/types";

const seed = createSeedState();
const ctxFor = (inv: Invoice, invoices: Invoice[] = seed.invoices) => ({ today: "2026-11-29", invoices, contractRates: [], vendor: seed.vendors.find((v) => v.id === inv.vendorId), config: DEFAULT_CONFIG });
const withLines = (base: Invoice, lines: Partial<Invoice["lineItems"][number]>[], extra: Partial<Invoice> = {}): Invoice => ({
  ...base, ...extra, lineItems: lines.map((l, i) => ({ ...base.lineItems[0], id: `x${i}`, ...l })),
});

describe("IBAN detection", () => {
  const base = seed.invoices[0];
  it("does not mistake a product description for an account number", () => {
    const inv = withLines(base, [{ description: "PO12 STANDARD SUPPORT PLAN" }]);
    expect(extractIbans(inv)).toEqual([]);
    expect(paymentGuardFindings(inv, ctxFor(inv))).toEqual([]);
  });
  it("still finds a real IBAN, and ignores a word that follows it", () => {
    const inv = withLines(base, [{ description: "Pay to NL91ABNA0417164300 INVOICE 12" }]);
    expect(extractIbans(inv)).toEqual(["NL91ABNA0417164300"]);
    expect(paymentGuardFindings(inv, ctxFor(inv))).toEqual([]);
  });
  it("still flags a real-looking IBAN with a bad checksum", () => {
    const inv = withLines(base, [{ description: "IBAN NL91 ABNA 0417 1643 01" }]);
    expect(paymentGuardFindings(inv, ctxFor(inv)).some((f) => /Invalid IBAN/.test(f.title))).toBe(true);
  });
});

describe("collection-fee cap uses the right principal", () => {
  it("does not subtract a fee line that is not part of the subtotal", () => {
    const base = seed.invoices[0];
    // €1,000 of services + a €150 collection fee booked as a fee line: the cap is 15% of €1,000 = €150, so this is exactly allowed.
    const inv = withLines(base, [
      { description: "Services", kind: "item", quantity: "1", unitPrice: "1000.00", total: "1000.00" },
      { description: "Incassokosten", kind: "fee", quantity: "1", unitPrice: "150.00", total: "150.00" },
    ], { subtotal: "1000.00", fees: "150.00" });
    expect(wkiStaircaseFindings(inv, ctxFor(inv)).filter((f) => f.id.includes("bik-staffel"))).toEqual([]);
  });
});

describe("inflation benchmark", () => {
  it("has no benchmark before the table starts, and is EUR-only", () => {
    expect(benchmarkRateForYear(2019, "EUR")).toBeNull();
    expect(benchmarkRateForYear(2031, "EUR")!.rate).toBe(2.6);
    const jump = (cur: string, d: string): Invoice => ({ ...seed.invoices[0], currency: cur as Invoice["currency"], date: d, lineItems: [{ ...seed.invoices[0].lineItems[0], unitPrice: "200.00", quantity: "1", total: "200.00" }] });
    const prev = { ...jump("USD", "2025-11-01"), id: "p", lineItems: [{ ...seed.invoices[0].lineItems[0], unitPrice: "100.00", quantity: "1", total: "100.00" }] };
    const now = { ...jump("USD", "2026-11-01"), id: "n", createdAt: 9e12 };
    expect(inflationIndexFindings(now, ctxFor(now, [prev, now]))).toEqual([]);
  });
});

describe("Benford leading digit", () => {
  it("counts amounts below 1 instead of dropping them", () => {
    const base = seed.invoices[0];
    const lines = Array.from({ length: 12 }, (_, i) => ({ description: `L${i}`, quantity: "1", unitPrice: "0.05", total: "0.05" }));
    const inv = withLines(base, lines);
    // every amount (0.05) starts with 5, so a 12-line sample must be scored (it was silently skipped before)
    expect(analyzeVendorForensics([inv]).benfordChiSquare).not.toBeNull();
  });
});

describe("negotiation playbook spend", () => {
  it("counts a re-sent invoice once", () => {
    const orbit = seed.vendors.find((v) => v.id === "v-orbit")!;
    const withDup = buildNegotiationPlaybook(orbit, seed.invoices, "2026-11-29")!;
    const without = buildNegotiationPlaybook(orbit, seed.invoices.filter((i) => i.id !== "inv-orbit-resend"), "2026-11-29")!;
    expect(withDup.annualizedSpend).toBe(without.annualizedSpend);
  });
  it("never adds a second currency into the total", () => {
    const orbit = seed.vendors.find((v) => v.id === "v-orbit")!;
    const usd = { ...seed.invoices.find((i) => i.id === "inv-orbit-1")!, id: "usd", currency: "USD" as const, total: "99999.00", date: "2026-01-01" };
    const a = buildNegotiationPlaybook(orbit, seed.invoices, "2026-11-29")!;
    const b = buildNegotiationPlaybook(orbit, [...seed.invoices, usd], "2026-11-29")!;
    expect(b.annualizedSpend).toBe(a.annualizedSpend);
  });
});

import { parseContractText } from "./audit/contract-parser";
import { toAmount, findDuplicatePayments } from "./payments/match";

describe("contract renewal date", () => {
  it("takes the labelled renewal date, not the first date in the text", () => {
    expect(parseContractText("Contract start 2024-01-15. Renews on 2026-12-31. Notice period of 60 days.").renewalDate).toBe("2026-12-31");
    expect(parseContractText("Looptijd tot 31-12-2026, ingangsdatum 01-01-2024").renewalDate).toBe("2026-12-31");
  });
  it("does not guess among several unlabelled dates", () => {
    const r = parseContractText("Agreement 2024-01-15, addendum 2025-06-01");
    expect(r.renewalDate).toBeUndefined();
  });
  it("accepts a single date that is not a start date", () => {
    expect(parseContractText("Agreement valid 2027-03-01").renewalDate).toBe("2027-03-01");
  });
});

describe("negotiation notice deadline", () => {
  it("does not invent a 30-day notice period", () => {
    const orbit = { ...seed.vendors.find((v) => v.id === "v-orbit")!, contract: { renewalDate: "2026-12-20" } };
    expect(buildNegotiationPlaybook(orbit, seed.invoices, "2026-11-29")!.daysToNoticeDeadline).toBeNull();
    const withNotice = { ...orbit, contract: { renewalDate: "2026-12-20", noticeDays: 10 } };
    expect(buildNegotiationPlaybook(withNotice, seed.invoices, "2026-11-29")!.daysToNoticeDeadline).toBe(11);
  });
});

describe("bank amounts", () => {
  it("reads a lone-dot thousands separator, and keeps real decimals", () => {
    expect(toAmount("1.234")).toBe("1234");
    expect(toAmount("12.345.678")).toBe("12345678");
    expect(toAmount("12.50")).toBe("12.50");
    expect(toAmount("0.023")).toBe("0.023");
  });
});

describe("duplicate payments", () => {
  it("a re-sent invoice does not explain a second payment", () => {
    const base = seed.invoices.find((i) => i.id === "inv-orbit-6")!;
    const resend = seed.invoices.find((i) => i.id === "inv-orbit-resend")!;
    const tx = (line: number) => ({ date: "2026-11-10", description: "ORBIT WORKSPACE", amount: base.total, line });
    const dups = findDuplicatePayments([tx(2), tx(3)], [base, resend]);
    expect(dups.length).toBe(1);
    expect(dups[0].kind).toBe("same-invoice"); // matched against the invoice, not just a "same amount twice" pattern
    expect(dups[0].refundable.toFixed(2)).toBe(base.total);
  });
});

import { actions, getSnapshotState, setRepository } from "./data/store";
import { parseStoredState } from "./data/validate-state";
import type { AppState } from "./types";

const memoryRepo = (initial: AppState) => { let saved = initial; return { load: () => ({ state: saved, dropped: 0 }), save: (s: AppState) => { saved = s; return true; }, clear: () => {} }; };

describe("saved-data integrity", () => {
  it("rebuilds a vendor that an invoice points at but the backup lost", () => {
    const s = createSeedState();
    const raw = JSON.stringify({ ...s, vendors: s.vendors.filter((v) => v.id !== "v-orbit") });
    const parsed = parseStoredState(raw)!;
    expect(parsed.state.vendors.some((v) => v.id === "v-orbit" && v.name === "Orbit Workspace")).toBe(true);
    expect(parsed.state.invoices.every((i) => parsed.state.vendors.some((v) => v.id === i.vendorId))).toBe(true);
  });
  it("deleting an invoice also removes the reasons saved for its findings", () => {
    const s = { ...createSeedState(), decisions: { "inv-orbit-1:x": "dismissed" as const, "inv-orbit-2:x": "dismissed" as const }, decisionReasons: { "inv-orbit-1:x": "fine", "inv-orbit-2:x": "ok" } };
    setRepository(memoryRepo(s));
    actions.deleteInvoice("inv-orbit-1");
    expect(getSnapshotState().decisionReasons).toEqual({ "inv-orbit-2:x": "ok" });
  });
  it("removing the sample keeps a vendor you added that has no invoices yet", () => {
    const s = createSeedState();
    s.vendors.push({ id: "v-mine", name: "My vendor", category: "Other", billing: "fixed", monitoring: { enabled: true, notify: true } });
    setRepository(memoryRepo(s));
    actions.removeSample();
    expect(getSnapshotState().vendors.map((v) => v.id)).toEqual(["v-mine"]);
  });
});
