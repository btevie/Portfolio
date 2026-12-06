import { beforeEach, describe, expect, it, vi } from "vitest";
import { createSeedState } from "./data/seed";
import { auditAll } from "./data/selectors";
import { actions, getSnapshotState, setRepository } from "./data/store";
import type { AppState, Invoice } from "./types";

vi.mock("./clipboard", () => ({ copySensitive: vi.fn(async () => {}) }));
import { copySensitive } from "./clipboard";
import { disputeMessageText, pushBack } from "./push-back";

const bill = (n: number, fee: boolean): Invoice => ({
  id: `p${n}`, vendorId: "vp", vendorName: "Pip", number: `P${n}`, date: `2026-0${n}-01`, dueDate: `2026-0${n}-20`, currency: "EUR",
  lineItems: [{ id: `p${n}a`, description: "Hosting", quantity: "1", unitPrice: "2000", total: "2000", kind: "item" }, ...(fee ? [{ id: `p${n}f`, description: "Admin fee", quantity: "1", unitPrice: "99", total: "99", kind: "fee" as const }] : [])],
  subtotal: "2000", discounts: "0", fees: fee ? "99" : "0", taxAmount: "0", total: fee ? "2099" : "2000", paymentStatus: "unpaid", source: "upload", createdAt: n,
});
const fixture = (): AppState => ({ ...createSeedState(), recovery: [], decisions: {}, vendors: [{ id: "vp", name: "Pip", category: "Other", billing: "fixed", monitoring: { enabled: true, notify: true } }], invoices: [bill(1, false), bill(2, false), bill(3, false), bill(4, true)] });

describe("one-tap push back", () => {
  beforeEach(() => setRepository({ load: () => ({ state: fixture(), dropped: 0 }), save: () => true, clear: () => {} }));
  it("confirms, tracks once, and copies the message without sending anything", async () => {
    const s = getSnapshotState();
    const inv = s.invoices.find((i) => i.id === "p4")!;
    const f = auditAll(s).p4.findings.find((x) => x.ruleId === "unexpected_fee")!;
    expect(await pushBack(inv, f, "Sam")).toBe(true);
    expect(await pushBack(inv, f, "Sam")).toBe(true);
    const after = getSnapshotState();
    expect(after.decisions[f.id]).toBe("confirmed");
    expect(after.recovery.filter((r) => r.findingId === f.id)).toHaveLength(1);
    expect(after.recovery[0].amount).toBe(f.amountAtRisk);
    expect(vi.mocked(copySensitive).mock.calls[0][0]).toBe(disputeMessageText(inv, f, "Sam"));
  });
});
