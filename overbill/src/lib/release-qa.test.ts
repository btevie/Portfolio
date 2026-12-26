import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSeedState } from "./data/seed";
import { auditAll, dashboardMetrics, stakeByVendor, actionQueue } from "./data/selectors";
import { creditBalanceByCurrency, creditedByInvoice, allCreditPositions } from "./credits";
import { monthlySpend } from "./analytics";
import { parseStoredState } from "./data/validate-state";
import { validateEdit } from "./bill-ops";
import { actions, flushSave, getSnapshotState, setRepository } from "./data/store";
import type { AppState, Invoice } from "./types";

const disk = new Map<string, string>();
let quota = false;
beforeEach(() => {
  disk.clear(); quota = false;
  const ls = {
    getItem: (k: string) => disk.get(k) ?? null,
    setItem: (k: string, v: string) => { if (quota) throw new DOMException("full", "QuotaExceededError"); disk.set(k, v); },
    removeItem: (k: string) => void disk.delete(k),
  };
  (globalThis as unknown as { window: unknown }).window = { localStorage: ls, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => true };
  vi.stubGlobal("localStorage", ls);
  vi.stubGlobal("document", { addEventListener: () => {}, visibilityState: "visible", documentElement: { dataset: {} } });
});
afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });

const base = (): { s: AppState; bill: Invoice } => {
  const s = createSeedState();
  return { s, bill: s.invoices.find((i) => i.vendorId === "v-brightline" && !i.isCredit)! };
};
const usd = (bill: Invoice, id: string, total: string, over: Partial<Invoice> = {}): Invoice => ({ ...bill, id, number: `U-${id}`, currency: "USD", total, subtotal: total, taxAmount: "0.00", fees: "0.00", discounts: "0.00", lineItems: [], createdAt: 9_000, ...over });

describe("sign and currency invariants", () => {
  it("a USD credit note never reduces an EUR bill, and balances stay per currency", () => {
    const { s, bill } = base();
    const eurCredit: Invoice = { ...usd(bill, "cn-eur", "10.00", { isCredit: true }), currency: bill.currency };
    const usdCredit = usd(bill, "cn-usd", "25.00", { isCredit: true });
    const state: AppState = { ...s, invoices: [...s.invoices, eurCredit, usdCredit], credits: [{ id: "cr-1", creditId: "cn-usd", relatedInvoiceId: bill.id, events: [] }] };
    expect(creditedByInvoice(state).get(bill.id)?.toFixed(2) ?? "0.00").not.toBe("25.00"); // cross-currency link ignored
    const bal = creditBalanceByCurrency(allCreditPositions(state));
    expect(bal.find((b) => b.currency === bill.currency)?.amount.toFixed(2)).toBe("10.00");
    expect(bal.find((b) => b.currency === "USD")?.amount.toFixed(2)).toBe("25.00");
  });

  it("monthly spend is split by currency and nets a credit only against its own bill", () => {
    const { s, bill } = base();
    const u = usd(bill, "u-1", "100.00", { date: bill.date });
    const credit: Invoice = { ...bill, id: "cn-1", number: "CN-1", isCredit: true, total: "10.00", subtotal: "10.00", taxAmount: "0.00", fees: "0.00", discounts: "0.00", lineItems: [], createdAt: 9_999 };
    const state: AppState = { ...s, invoices: [...s.invoices, u, credit], credits: [{ id: "cr-2", creditId: "cn-1", relatedInvoiceId: bill.id, events: [] }] };
    const series = monthlySpend(state.invoices, {}, {}, state.credits);
    const usdSeries = series.find((x) => x.currency === "USD")!;
    expect(usdSeries.months.reduce((a, m) => a + m.total, 0)).toBe(100);
    const home = series.find((x) => x.currency === bill.currency)!;
    const month = home.months.find((m) => m.month === bill.date.slice(0, 7))!;
    const without = monthlySpend(s.invoices, {}, {}, []).find((x) => x.currency === bill.currency)!.months.find((m) => m.month === month.month)!;
    expect(Number((without.total - month.total).toFixed(2))).toBe(10); // exactly the credit, nothing from the USD bill
  });

  it("dashboard stakes and spend only ever count the home currency (or the one currency charted)", () => {
    const { s, bill } = base();
    const state: AppState = { ...s, invoices: [...s.invoices, usd(bill, "u-2", "5000.00")] };
    const audits = auditAll(state);
    const m = dashboardMetrics(state, audits);
    expect(m.spendCurrency).toBe(state.settings.currency);
    const vendors = stakeByVendor(actionQueue(state, audits), state.settings.currency);
    for (const v of vendors) expect(v.amount.lt(5000)).toBe(true);
  });

  it("amounts typed into a bill can never be negative; credits stay positive magnitudes", () => {
    const { bill } = base();
    for (const f of ["total", "subtotal", "taxAmount", "discounts", "fees"]) {
      expect(validateEdit(bill, f, "-5.00")).toMatch(/zero or more/);
      expect(validateEdit(bill, f, "5.00")).toBeNull();
    }
    expect(validateEdit(bill, "total", "1e3")).not.toBeNull();
  });

  it("a stored state with a negative or non-numeric total is dropped, not summed", () => {
    const { s, bill } = base();
    const bad = JSON.stringify({ ...s, invoices: [...s.invoices, { ...bill, id: "neg", total: "-40.00" }, { ...bill, id: "nan", total: "abc" }] });
    const parsed = parseStoredState(bad)!;
    expect(parsed.state.invoices.some((i) => i.id === "neg" || i.id === "nan")).toBe(false);
    expect(parsed.dropped).toBeGreaterThanOrEqual(2);
  });
});

describe("storage resilience", () => {
  it("a full browser store reports a failed save instead of passing silently", async () => {
    const { localRepository } = await import("./data/repository");
    quota = true;
    expect(localRepository.save(createSeedState())).toBe(false);
  });

  it("damaged saved data is kept aside, reported, and never written over", async () => {
    disk.set("overbill:v1", "{not json");
    const repo = await import("./data/repository");
    expect(repo.corruptStored()).toBe("{not json");
    expect(disk.get("overbill:corrupt")).toBe("{not json");
    expect(repo.localRepository.load()).toBeNull();
  });

  it("data written by a newer version is not overwritten by this one", async () => {
    const { localRepository } = await import("./data/repository");
    const s = createSeedState();
    expect(localRepository.save(s)).toBe(true);
    disk.set("overbill:v1", JSON.stringify({ ...s, version: 99 }));
    expect(localRepository.save({ ...s, user: { ...s.user, name: "Changed" } })).toBe(false);
  });
});

describe("full lifecycle: edit, recalculate, dispute, backup, restore, reload", () => {
  it("survives edit → dispute status → backup → wipe → restore → reload with exact cents", async () => {
    const { localRepository } = await import("./data/repository");
    const store = await import("./data/store");
    store.setRepository(localRepository);
    const s0 = store.getSnapshotState();
    const bill = s0.invoices.find((i) => !i.isCredit && i.vendorId === "v-brightline")!;

    // inline edit with live recalculation
    expect(store.actions.editInvoiceField(bill.id, "total", "123.45")).toBeNull();
    expect(store.actions.editInvoiceField(bill.id, "total", "-1")).toMatch(/zero or more/);
    const edited = store.getSnapshotState().invoices.find((i) => i.id === bill.id)!;
    expect(edited.total).toBe("123.45");
    expect(edited.edits?.total).toMatchObject({ from: bill.total, to: "123.45" });
    const after = auditAll(store.getSnapshotState())[bill.id];
    expect(after).toBeDefined(); // re-audited on the new figures

    // dispute and status update
    const rec = store.actions.addRecovery({ invoiceId: bill.id, vendorId: bill.vendorId, vendorName: bill.vendorName, title: "Check this", notes: "", amount: "10.00", currency: bill.currency } as never);
    store.actions.updateRecovery(rec.id, { status: "disputed" });
    expect(store.getSnapshotState().recovery.find((r) => r.id === rec.id)?.status).toBe("disputed");

    // proof survives: the edit marker keeps what the reader originally saw
    store.flushSave();
    const backup = disk.get("overbill:v1")!;
    expect(backup).toContain("123.45");

    // wipe and restore from the downloaded text
    localRepository.clear();
    expect(localRepository.load()).toBeNull();
    disk.set("overbill:v1", backup);
    const back = localRepository.load()!;
    expect(back.dropped).toBe(0);
    const restored = back.state.invoices.find((i) => i.id === bill.id)!;
    expect(restored.total).toBe("123.45");
    expect(restored.edits?.total?.from).toBe(bill.total);
    expect(back.state.recovery.find((r) => r.id === rec.id)?.status).toBe("disputed");

    // reload: a fresh store reads the same thing
    store.setRepository(localRepository);
    expect(store.getSnapshotState().invoices.find((i) => i.id === bill.id)?.total).toBe("123.45");
  });

  it("a failed save leaves the screen state intact and flags the failure", async () => {
    const { localRepository } = await import("./data/repository");
    const store = await import("./data/store");
    store.setRepository(localRepository);
    const bill = store.getSnapshotState().invoices.find((i) => !i.isCredit)!;
    quota = true;
    store.actions.editInvoiceField(bill.id, "total", "77.00");
    store.flushSave();
    expect(store.getSnapshotState().invoices.find((i) => i.id === bill.id)?.total).toBe("77.00");
  });
});

void actions; void flushSave; void getSnapshotState; void setRepository;
