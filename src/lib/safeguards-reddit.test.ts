import { describe, expect, it } from "vitest";
import { priorDisputes } from "./dispute-history";
import { voidedRefundsDue } from "./ledger/voided-refunds";
import { parseClaimStatus, parseReasonCodes, deniedClaimChecks } from "./medical-audit/denials";
import { parseEobLines } from "./medical-audit/entry";
import { runMedicalAudit } from "./medical-audit/checks";
import { compoundLateRisk, unclearedPayments } from "./recon/late-proof";
import { staleAndVagueChecks } from "./recon/stale";
import type { AppState, Invoice, InvoiceLineItem, RecoveryRecord } from "./types";

let n = 0;
const li = (description: string, total: string): InvoiceLineItem => ({ id: `l${++n}`, description, quantity: "1", unitPrice: total, total, kind: "item" } as InvoiceLineItem);
const bill = (id: string, date: string, o: Partial<Invoice> = {}): Invoice => ({ id, vendorId: "v1", vendorName: "Northwind", number: `INV-${id}`, date, dueDate: "2027-12-31", currency: "EUR", lineItems: [li("Consulting 2026-01-01 to 2026-01-31", "100.00")], subtotal: "100.00", discounts: "0", fees: "0", taxAmount: "0", total: "100.00", paymentStatus: "unpaid", source: "upload", createdAt: ++n, ...o }) as Invoice;

describe("late bills compound with missing proof", () => {
  const late = (inv: Invoice, all: Invoice[]) => compoundLateRisk(staleAndVagueChecks(inv), all).filter((f) => f.kind === "stale_service");
  it("raises a late bill from a first-time sender with no proof, once", () => {
    const b = bill("a", "2026-06-15");
    const found = late(b, [b]);
    expect(found).toHaveLength(1);
    const [f] = found;
    expect(f.kind).toBe("stale_service");
    expect(f.severity).toBe("high");
    expect(f.evidence.join("|")).toContain("first bill from this sender");
    expect(f.evidence.join("|")).toContain("no purchase order or receipt");
  });
  it("leaves it alone when the sender is known and a PO is printed", () => {
    const old = bill("o", "2026-05-01", { lineItems: [li("Support", "50.00")], total: "50.00" });
    const b = bill("a", "2026-06-15", { lineItems: [li("Consulting 2026-01-01 to 2026-01-31 PO 7731", "100.00")] });
    const before = staleAndVagueChecks(b).filter((f) => f.kind === "stale_service"), after = compoundLateRisk(before, [old, b]);
    expect(after).toEqual(before);
  });
  it("flags a sender that was quiet for a year", () => {
    const old = bill("o", "2025-01-01", { lineItems: [li("Support", "50.00")], total: "50.00" });
    const b = bill("a", "2026-06-15", { lineItems: [li("Consulting 2026-01-01 to 2026-01-31 PO 7731", "100.00")] });
    expect(late(b, [old, b])[0].evidence.join("|")).toContain("sent nothing for");
  });
});

describe("uncleared payments", () => {
  it("flags a payment never matched to a statement after two weeks, not before", () => {
    const b = bill("a", "2026-11-01", { paymentStatus: "paid", paidOn: "2026-11-02" });
    expect(unclearedPayments([b], "2026-11-10")).toHaveLength(0);
    const f = unclearedPayments([b], "2026-12-01");
    expect(f).toHaveLength(1);
    expect(f[0].severity).toBe("medium");
    expect(unclearedPayments([b], "2026-12-20")[0].severity).toBe("high");
    expect(unclearedPayments([{ ...b, postedOn: "2026-11-03" }], "2026-12-20")).toHaveLength(0);
  });
});

describe("voided bills and partial refunds", () => {
  const voided = bill("v", "2026-03-01", { paymentStatus: "paid", total: "100.00", voided: { on: "2026-03-05" } });
  const rec = (o: Partial<RecoveryRecord>): RecoveryRecord => ({ id: "r1", vendorId: "v1", vendorName: "Northwind", invoiceId: "v", title: "Refund", amount: "100.00", currency: "EUR", status: "disputed", notes: "", createdAt: "2026-03-06", updatedAt: "2026-03-06", ...o });
  const st = (recovery: RecoveryRecord[]) => ({ invoices: [voided], recovery }) as Pick<AppState, "invoices" | "recovery">;
  it("owes the full payment until something comes back", () => { expect(voidedRefundsDue(st([]))[0].due).toBe("100.00"); });
  it("counts a partial refund once", () => {
    const d = voidedRefundsDue(st([rec({ recoveredAmount: "40.00" })]));
    expect(d[0]).toMatchObject({ paid: "100.00", back: "40.00", due: "60.00" });
  });
  it("never goes below zero, and a dismissed case counts for nothing", () => {
    expect(voidedRefundsDue(st([rec({ recoveredAmount: "100.00" })]))).toEqual([]);
    expect(voidedRefundsDue(st([rec({ recoveredAmount: "250.00" })]))).toEqual([]);
    expect(voidedRefundsDue(st([rec({ recoveredAmount: "40.00", status: "dismissed" })]))[0].due).toBe("100.00");
  });
  it("adds credit applied to refund received without double counting either", () => {
    const d = voidedRefundsDue(st([rec({ recoveredAmount: "30.00", appliedAmount: "20.00" })]));
    expect(d[0].due).toBe("50.00");
  });
});

describe("claim denials and EOB codes", () => {
  it("keeps reason codes exactly as printed and reads their group", () => {
    expect(parseReasonCodes("CO-45; N130")).toEqual([{ raw: "CO-45", group: "CO", code: "45" }, { raw: "N130" }]);
    expect(parseReasonCodes("PR1")[0]).toEqual({ raw: "PR1", group: "PR", code: "1" });
    expect(parseClaimStatus("Denied")).toBe("denied");
    expect(parseClaimStatus("not processed")).toBe("unprocessed");
  });
  it("reads optional status and codes from pasted EOB rows", () => {
    const [e] = parseEobLines("99213,2026-02-01,200.00,120.00,0.00,0.00,Visit,denied,CO-50", "USD");
    expect(e.claimStatus).toBe("denied");
    expect(e.reasonCodes).toEqual([{ raw: "CO-50", group: "CO", code: "50" }]);
    expect(parseEobLines("99213,2026-02-01,200.00,120.00,96.00,24.00,Visit", "USD")[0].claimStatus).toBeUndefined();
  });
  const bill1 = { currency: "USD", lines: [{ id: "b1", code: "99213", serviceDate: "2026-02-01", units: 1, amountMinor: 20000, description: "Visit" }] };
  const eob = (claimStatus: "denied" | "paid", codes: string) => ({ lines: [{ id: "e1", label: "Visit", code: "99213", serviceDate: "2026-02-01", billedMinor: 20000, insurerPaidMinor: 0, patientRespMinor: 0, claimStatus, reasonCodes: parseReasonCodes(codes) }] });
  it("a CO denial billed to you is disputable for the whole line, with the codes in the proof", () => {
    const [f] = deniedClaimChecks(bill1, eob("denied", "CO-50"));
    expect(f).toMatchObject({ kind: "denied_claim_charge", amountMinor: 20000, lineIds: ["b1"] });
    expect(f.proof.join("|")).toContain("CO-50");
    expect(runMedicalAudit(bill1, eob("denied", "CO-50")).linesMinor).toBe(20000);
  });
  it("a patient-responsibility denial is a prompt only, and a paid claim raises nothing", () => {
    const [f] = deniedClaimChecks(bill1, eob("denied", "PR-1"));
    expect(f.amountMinor).toBe(0);
    expect(deniedClaimChecks(bill1, eob("paid", "CO-45"))).toEqual([]);
  });
});

describe("prior dispute cue", () => {
  const rec = (o: Partial<RecoveryRecord>): RecoveryRecord => ({ id: "r1", vendorId: "v1", vendorName: "Northwind", invoiceId: "old", title: "Late fee", amount: "12.00", currency: "EUR", status: "disputed", notes: "", createdAt: "2026-10-02", updatedAt: "2026-10-02", ...o });
  const inv = { id: "new", vendorId: "v1", vendorName: "Northwind" };
  it("surfaces an open dispute from the same vendor with what is still not back", () => {
    const [d] = priorDisputes({ recovery: [rec({ recoveredAmount: "2.00" })] }, inv, "2026-12-01");
    expect(d).toMatchObject({ outstanding: "10.00", claimed: "12.00", ageDays: 60, onThisBill: false, overdue: false });
    expect(d.text).toContain("Late fee");
  });
  it("marks an overdue follow-up and ignores other vendors, flagged-only, dismissed and fully settled cases", () => {
    expect(priorDisputes({ recovery: [rec({ followUpDate: "2026-11-01" })] }, inv, "2026-12-01")[0].overdue).toBe(true);
    const none = [rec({ vendorId: "v2", vendorName: "Other" }), rec({ status: "flagged" }), rec({ status: "dismissed" }), rec({ status: "recovered" }), rec({ recoveredAmount: "12.00" })];
    expect(priorDisputes({ recovery: none }, inv, "2026-12-01")).toEqual([]);
  });
});
