import { describe, expect, it } from "vitest";
import { createSeedState } from "./data/seed";
import { diffStates, mergeBackupText, mergeStates } from "./data/merge";
import { redactState, redactedBundleText } from "./data/redact-bundle";
import { parseStoredState } from "./data/validate-state";
import { auditAllUncached } from "./data/selectors";
import { baselinePolicy } from "./credits";
import { detectBaselineShifts } from "./baseline";
import { allocateCredit, allocationTargets, proposeAllocation } from "./allocate";
import { storageLevel } from "./diagnostics";
import type { AppState, Invoice, RecoveryRecord } from "./types";

const bill = (id: string, date: string, amount: string, extra: Partial<Invoice> = {}): Invoice => ({
  id, vendorId: "v1", vendorName: "Acme Hosting", number: `INV-${id}`, date, dueDate: date, currency: "EUR",
  lineItems: [{ id: `${id}-l1`, description: "Server plan", quantity: "1", unitPrice: amount, total: amount, kind: "item" }],
  subtotal: amount, discounts: "0.00", fees: "0.00", taxAmount: "0.00", total: amount, paymentStatus: "unpaid", source: "upload", createdAt: Number(date.replace(/-/g, "")), ...extra,
});
const world = (invoices: Invoice[], extra: Partial<AppState> = {}): AppState => ({
  ...createSeedState(), vendors: [{ id: "v1", name: "Acme Hosting", category: "Software", billing: "fixed", monitoring: { enabled: true, notify: true } }],
  invoices, contractRates: [], recovery: [], credits: [], decisions: {}, ...extra,
});
const audit = (s: AppState) => auditAllUncached(s, baselinePolicy(s), "2026-12-06");
const priceIds = (s: AppState, id: string) => audit(s)[id].findings.filter((f) => f.ruleId === "price_history").map((f) => f.id);

describe("merge", () => {
  const local = world([bill("a", "2026-01-01", "100.00"), bill("mine", "2026-02-01", "100.00")]);
  const file = world([bill("a", "2026-01-01", "120.00"), bill("b", "2026-03-01", "100.00")]);
  it("previews without changing anything", () => {
    const d = diffStates(local, file);
    expect(d.added.map((x) => x.id)).toEqual(["b"]);
    expect(d.conflicts.map((x) => x.key)).toEqual(["invoices/a"]);
    expect(d.localOnly).toBe(1);
  });
  it("keeps local edits unless the file's version is chosen, and never removes", () => {
    const kept = mergeStates(local, file);
    expect(kept.invoices.map((i) => [i.id, i.total])).toEqual([["a", "100.00"], ["mine", "100.00"], ["b", "100.00"]]);
    expect(mergeStates(local, file, { "invoices/a": "incoming" }).invoices[0].total).toBe("120.00");
  });
  it("treats two cases for one finding as a conflict, not a silent drop", () => {
    const r = (id: string): RecoveryRecord => ({ id, vendorId: "v1", vendorName: "Acme Hosting", findingId: "a:dates:future", title: id, amount: "5.00", currency: "EUR", status: "flagged", notes: "", createdAt: "2026-01-01", updatedAt: "2026-01-01" });
    const res = mergeBackupText({ ...local, recovery: [r("c1")] }, JSON.stringify({ ...file, recovery: [r("c2")] }));
    expect(res.ok && res.state.recovery.map((c) => c.id)).toEqual(["c1"]);
  });
  it("rejects a file that is not a backup", () => expect(mergeBackupText(local, "{}").ok).toBe(false));
});

describe("redaction", () => {
  const seed = createSeedState();
  const { state, audits, fidelity } = redactState({ ...seed, user: { id: "u", name: "Jane Roe", email: "jane@example.com", company: "Roe BV" } }, () => 0.37, "2026-12-06");
  it("reproduces every finding with the same rule and amount", () => {
    expect(fidelity.findings).toBeGreaterThan(0);
    expect(fidelity.matched).toBe(fidelity.findings);
    expect(Object.values(audits).flatMap((a) => a.findings)).toHaveLength(fidelity.findings);
  });
  it("hides names, ids and numbers but keeps amounts", () => {
    const text = JSON.stringify(state);
    for (const secret of [...seed.vendors.flatMap((v) => [v.name, v.id]), "Jane Roe", "jane@example.com", ...seed.invoices.map((i) => i.id)]) expect(text).not.toContain(`"${secret}"`);
    for (const v of seed.vendors) expect(text.toLowerCase()).not.toContain(v.name.toLowerCase());
    expect(state.invoices.map((i) => i.total)).toEqual(seed.invoices.map((i) => i.total));
  });
  it("is itself a readable backup", () => expect(parseStoredState(redactedBundleText(seed).text)?.dropped).toBe(0));
});

describe("baseline restart", () => {
  const bills = [bill("a", "2026-01-01", "100.00"), bill("b", "2026-02-01", "100.00"), bill("c", "2026-03-01", "100.00"), bill("d", "2026-04-01", "150.00"), bill("e", "2026-05-01", "150.00"), bill("f", "2026-06-01", "150.00")];
  const base = world(bills);
  const dismissed = { ...base, decisions: Object.fromEntries([...priceIds(base, "d"), ...priceIds(base, "e")].map((id) => [id, "dismissed" as const])) };
  it("needs two expected changes in a row", () => {
    expect(detectBaselineShifts(base)).toEqual([]);
    expect(detectBaselineShifts(dismissed)).toMatchObject([{ from: "2026-04-01", level: "150.00", invoiceIds: ["d", "e"] }]);
  });
  it("stops flagging the new level after a restart, and survives a reload", () => {
    expect(priceIds(dismissed, "f").length).toBeGreaterThan(0);
    const done = { ...dismissed, recalibrations: { "v1|EUR": { from: "2026-04-01", on: "2026-12-06" } } };
    expect(priceIds(done, "f")).toEqual([]);
    expect(detectBaselineShifts(done)).toEqual([]);
    expect(parseStoredState(JSON.stringify(done))?.state.recalibrations).toEqual(done.recalibrations);
  });
  it("offers nothing once the price moves back", () => expect(detectBaselineShifts({ ...dismissed, invoices: [...bills.slice(0, 5), bill("f", "2026-06-01", "100.00")] })).toEqual([]));
});

describe("credit allocation", () => {
  const credit = bill("cn", "2026-05-01", "100.01", { isCredit: true });
  const dispute: RecoveryRecord = { id: "c1", vendorId: "v1", vendorName: "Acme Hosting", invoiceId: "b", title: "x", amount: "30.00", currency: "EUR", status: "disputed", notes: "", createdAt: "2026-04-01", updatedAt: "2026-04-01" };
  const s = world([bill("a", "2026-01-01", "50.00"), bill("b", "2026-02-01", "60.00", { paidAmount: "0.02" }), bill("usd", "2026-02-01", "60.00", { currency: "USD" }), credit], { recovery: [dispute] });
  const ctx = (() => { let n = 0; return { id: () => `e${++n}`, now: () => "2026-12-06T00:00:00.000Z", today: "2026-12-06" }; })();
  const input = { mode: "applied" as const, date: "2026-12-01", reference: "stmt 4", confirmed: true };
  it("fills disputed bills first, to the exact cent", () => {
    const p = proposeAllocation(allocationTargets(s, "cn", "applied"), "100.01");
    expect(p.lines.map((l) => [l.key, l.amount])).toEqual([["b", "59.98"], ["a", "40.03"]]);
    expect(p.left).toBe("0.00");
  });
  it("records every line and the dispute, then shrinks capacity", () => {
    const r = allocateCredit(s, "cn", { ...input, amounts: { b: "59.98", a: "40.03" } }, ctx);
    if (!r.ok) throw new Error(r.error);
    expect(r.state.credits[0].events).toHaveLength(2);
    expect(r.state.recovery[0].appliedAmount).toBe("30.00");
    expect(allocationTargets(r.state, "cn", "applied").map((t) => [t.key, t.capacity])).toEqual([["a", "9.97"]]);
  });
  it("is all or nothing", () => {
    expect(allocateCredit(s, "cn", { ...input, amounts: { b: "59.98", a: "40.04" } }, ctx).ok).toBe(false);
    expect(allocateCredit(s, "cn", { ...input, amounts: { a: "1.001" } }, ctx).ok).toBe(false);
    expect(allocateCredit(s, "cn", { ...input, confirmed: false, amounts: { a: "1" } }, ctx).ok).toBe(false);
  });
  it("sends refunds against open disputes", () => {
    const r = allocateCredit(s, "cn", { ...input, mode: "refunded", amounts: { c1: "30.00" } }, ctx);
    expect(r.ok && r.state.recovery[0].status).toBe("recovered");
  });
});

describe("storage warnings", () => {
  it("warns near the limit", () => expect([0, 8, 9.5].map((mb) => storageLevel(mb * 1_048_576).level)).toEqual(["ok", "warn", "critical"]));
});
