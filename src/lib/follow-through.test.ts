import { describe, expect, it } from "vitest";
import { caseFileText } from "./case-file";
import { disputeAging } from "./dispute-aging";
import { escalationFor } from "./escalation";
import { openBackup } from "./open-backup";
import { recoveryStats } from "./data/selectors";
import { createSeedState } from "./data/seed";
import { inspectWorkspace, workspaceFile } from "./guard/sovereignty";
import { applyEvent, formalNoticeOn } from "./recovery";
import type { RecoveryRecord } from "./types";

const rec = (over: Partial<RecoveryRecord> = {}): RecoveryRecord => ({ id: "rec-1", vendorId: "v-1", vendorName: "Acme", title: "Charged twice", amount: "80.00", currency: "EUR", status: "flagged", notes: "", createdAt: "2026-10-01", updatedAt: "2026-10-01", ...over });
const bill = { ...createSeedState().invoices[0], id: "inv-x", total: "100.00" };

describe("formal notice", () => {
  it("is only dated when the person recorded one", () => {
    const plain = applyEvent(rec(), { kind: "contacted", date: "2026-10-02", text: "Message sent" }, "2026-10-02");
    expect(formalNoticeOn(plain)).toBeFalsy();
    const formal = applyEvent(plain, { kind: "contacted", date: "2026-10-20", text: "Formal notice sent", formal: true }, "2026-10-20");
    expect(formalNoticeOn(formal)).toBe("2026-10-20");
    expect(caseFileText(plain)).toMatch(/none recorded/i);
    expect(caseFileText(formal)).toContain("2026-10-20");
  });
});

describe("open case totals", () => {
  const cases = [rec({ id: "a", invoiceId: "inv-x", findingId: "f1", amount: "100.00", status: "disputed" }), rec({ id: "b", invoiceId: "inv-x", findingId: "f2", amount: "30.00" })];
  it("never add up to more than the bill they are on", () => {
    expect(recoveryStats(cases, "EUR", { invoices: [bill], decisions: {} }).potential.toFixed(2)).toBe("100.00");
    expect(recoveryStats(cases, "EUR", { invoices: [bill], decisions: {} }).disputed.toFixed(2)).toBe("100.00");
  });
  it("leave out a case never raised whose finding was called fine", () => {
    const s = recoveryStats([cases[1]], "EUR", { invoices: [bill], decisions: { f2: "dismissed" } });
    expect(s.potential.toFixed(2)).toBe("0.00");
  });
});

describe("quotes and statements in a backup", () => {
  it("travel with the workspace file and are covered by its checksum", () => {
    const recon = { quotes: [], statements: [], holds: [], dismissed: ["x"], links: [], rejected: [], rates: [] };
    const file = workspaceFile(createSeedState(), null, undefined, undefined, new Date("2026-10-01T00:00:00Z"), recon);
    const read = inspectWorkspace(file);
    expect(read.ok && read.ws.recon).toEqual(recon);
    expect(read.ok && read.ws.integrity).toBe("verified");
    expect(inspectWorkspace(file.replace('"x"', '"y"')).ok).toBe(false);
  });
});

describe("letters after money has come back", () => {
  const sent = applyEvent(rec({ amount: "100.00" }), { kind: "contacted", date: "2026-10-01", text: "Sent" }, "2026-10-01");
  const partly = { ...sent, recoveredAmount: "60.00" };
  const payable = { ...bill, payDetails: { ...bill.payDetails, method: "card" as const }, paidOn: undefined };
  it("ask only for the rest", () => {
    const letter = disputeAging(partly, "2026-10-20", { invoice: payable })!.template.body;
    expect(letter).toMatch(/still owed to me is €40\.00 \(€60\.00 of the €100\.00/);
    expect(escalationFor(partly, "2026-10-20")!.letter!.body).toContain("€40.00");
  });
  it("go to the bank only for a bill that was paid", () => {
    expect(disputeAging(sent, "2026-11-20", { invoice: { ...payable, paymentStatus: "unpaid" } })!.template.route).toBe("ombudsman");
    expect(disputeAging(sent, "2026-11-20", { invoice: { ...payable, paymentStatus: "paid" } })!.template.route).toBe("chargeback");
  });
});

describe("recovery screen backups", () => {
  it("accept a full backup file and the bare saved data, and nothing else", () => {
    const state = createSeedState();
    expect(openBackup(workspaceFile(state, null))).not.toBeNull();
    expect(openBackup(JSON.stringify(state))).not.toBeNull();
    expect(openBackup("{}")).toBeNull();
  });
});
