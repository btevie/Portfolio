import { describe, expect, it } from "vitest";
import { D } from "./audit/money";
import { createSeedState } from "./data/seed";
import { auditAll } from "./data/selectors";
import { parseStoredState } from "./data/validate-state";
import { buildDisputeKit, disputePackHtml } from "./dispute-kit";
import { cropRect, locateLines, validBox } from "./insights/boxes";
import { reportMarkdown, triageFile } from "./inbox/triage";
import { allocate, buildJournal, journalCsv } from "./ledger";
import { applyVendorRules, suggestRules } from "./vendor-rules";
import type { AppState, Invoice } from "./types";

const empty = (): AppState => ({ ...createSeedState(), vendors: [], invoices: [], contractRates: [], recovery: [], credits: [], decisions: {} });
const bill = (id: string, over: Partial<Invoice> = {}): Invoice => ({
  id, vendorId: "v1", vendorName: "Acme", number: id, date: "2026-01-10", dueDate: "2026-02-10", currency: "EUR",
  lineItems: [1, 2, 3].map((n) => ({ id: `${id}-l${n}`, description: `Service ${n}`, quantity: "1", unitPrice: "33.33", total: "33.33", kind: "item" as const, taxRate: "21" })),
  subtotal: "99.99", discounts: "0.00", fees: "0.00", taxAmount: "21.00", total: "120.99", paymentStatus: "unpaid", source: "upload", extraction: "pdf", createdAt: 1, ...over,
});
const withVendor = (invoices: Invoice[]): AppState => ({ ...empty(), vendors: [{ id: "v1", name: "Acme", category: "Other", billing: "fixed", monitoring: { enabled: true, notify: true }, taxCategory: "reclaimable_vat" }], invoices });

describe("source boxes", () => {
  const box = { page: 1, x: 0.1, y: 0.5, w: 0.8, h: 0.02 };
  it("locates lines, crops inside the page and survives a reload", () => {
    const inv = bill("a");
    const boxes = locateLines([{ text: "Service 2 33.33", box }], inv.lineItems);
    expect(boxes["a-l2"]).toEqual(box);
    const r = cropRect({ ...box, y: 0.99, h: 0.01 }, 1000, 1000);
    expect(r.sy + r.sh).toBeLessThanOrEqual(1000);
    const lines = inv.lineItems.map((l, i) => ({ ...l, box: i ? { ...box, x: 9 } : box }));
    const back = parseStoredState(JSON.stringify(withVendor([{ ...inv, lineItems: lines }])))!.state.invoices[0];
    expect(validBox(back.lineItems[0].box)).toBe(true);
    expect(back.lineItems[1].box).toBeUndefined();
  });
  it("puts snippets in the dispute pack and refuses anything but a PNG data URL", () => {
    const inv = bill("a");
    inv.lineItems[0].box = box;
    const f = { id: `a:arithmetic:x-a-l1`, invoiceId: "a", ruleId: "arithmetic" as const, classification: "LIKELY_ERROR" as const, severity: "high" as const, title: "t", explanation: "e", expected: "1", actual: "2", difference: "1", evidence: [], confidence: "high" as const, confidenceReason: "", uncertainty: "", recommendedAction: "", amountAtRisk: "1.00" };
    const kit = buildDisputeKit(inv, f, undefined, "Me");
    expect(disputePackHtml(inv, f, kit, "m", new Date(), [{ lineId: "a-l1", src: "data:image/png;base64,AAAA" }])).toContain('<img src="data:image/png;base64,AAAA"');
    expect(disputePackHtml(inv, f, kit, "m", new Date(), [{ lineId: "a-l1", src: 'x" onerror="y' }])).not.toContain("onerror");
  });
});

describe("journal", () => {
  it("allocates to the cent", () => {
    expect(allocate(D("100.00"), [D(1), D(1), D(1)]).map((d) => d.toFixed(2))).toEqual(["33.34", "33.33", "33.33"]);
  });
  it("balances invoices, credit notes and refunds", () => {
    const state = withVendor([bill("a"), bill("c", { isCredit: true, date: "2026-01-20" })]);
    state.recovery = [{ id: "r1", vendorId: "v1", vendorName: "Acme", title: "Back", amount: "10.00", currency: "EUR", status: "recovered", notes: "", createdAt: "2026-02-01", updatedAt: "2026-02-02", recoveredAmount: "10.00", confirmedAmount: "10.00" }];
    const { lines, entries } = buildJournal(state, {});
    expect(entries).toBe(3);
    for (const e of new Set(lines.map((l) => l.entry))) expect(lines.filter((l) => l.entry === e).reduce((a, l) => a.plus(l.debit || 0).minus(l.credit || 0), D(0)).toFixed(2)).toBe("0.00");
    expect(lines.find((l) => l.account === "VAT receivable")?.debit).toBe("21.00");
    expect(journalCsv(lines).split("\n")[0]).toContain("debit,credit");
  });
  it("holds back bills with open findings", () => {
    const state = withVendor([bill("a", { total: "500.00" })]);
    const r = buildJournal(state, auditAll(state));
    expect(r.entries).toBe(0);
    expect(r.skipped[0].reason).toMatch(/Open findings/);
  });
});

describe("vendor rules", () => {
  it("suggests after two repeats, then applies to new bills without overriding", () => {
    const flag = (id: string) => { const b = bill(id); b.lineItems[0].action = "hold"; return b; };
    expect(suggestRules(withVendor([flag("a")]), "v1")).toHaveLength(0);
    const s = suggestRules(withVendor([flag("a"), flag("b")]), "v1")[0];
    if (!("rule" in s)) throw new Error("expected a rule");
    const rules = [{ ...s.rule, id: "r", createdAt: "2026-01-01" }];
    expect(applyVendorRules(bill("n"), rules).lineItems[0].action).toBe("hold");
    const own = bill("o"); own.lineItems[0].action = "pay";
    expect(applyVendorRules(own, rules).lineItems[0].action).toBe("pay");
    expect(parseStoredState(JSON.stringify({ ...withVendor([]), vendorRules: rules }))!.state.vendorRules).toHaveLength(1);
  });
  it("offers to mute a check dismissed twice", () => {
    const state = withVendor([bill("a"), bill("b")]);
    state.decisions = { "a:tax:x": "dismissed", "b:tax:x": "dismissed" };
    expect(suggestRules(state, "v1").some((s) => "mute" in s && s.mute === "tax")).toBe(true);
  });
});

describe("inbox triage", () => {
  it("reports unreadable files and escapes document text", async () => {
    const r = await triageFile("bad.csv", new TextEncoder().encode("nonsense"), empty());
    expect(r.item.bucket).toBe("failed");
    expect(reportMarkdown([{ ...r.item, file: "<img>[x](y).csv" }], "now")).not.toContain("<img>");
  });
});
