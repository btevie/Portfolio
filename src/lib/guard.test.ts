import { beforeEach, describe, expect, it } from "vitest";
import { addMonths, cadences, isBusinessDay, sendDay, waterfall, type ShieldSettings } from "./cash-shield";
import { createSeedState } from "./data/seed";
import { parseEml } from "./extraction/eml";
import { extractLinks } from "./extraction/links";
import { emptyHygiene, hygieneItems, parseHygiene, reviewDue } from "./hygiene";
import { alreadyOnFile, looksLikeEml } from "./ingest/batch";
import { createRefVault, deleteRefVault, lockRefVault, REF_KEY, refFills, refView, saveRef, unlockRefVault } from "./ref-vault";
import type { Invoice } from "./types";

const base = createSeedState().invoices[0];
const bill = (id: string, date: string, total: string, patch: Partial<Invoice> = {}): Invoice => ({ ...base, id, vendorId: "v1", vendorName: "Acme", number: id, date, dueDate: date, total, currency: "EUR", paymentStatus: "paid", paidAmount: undefined, isCredit: false, extraction: undefined, lineItems: [], ...patch });
const set: ShieldSettings = { balance: "1000.00", buffer: "200.00", clearingDays: 1, horizonDays: 30, asOf: "2026-12-07", pending: [] };

describe("clearing days", () => {
  it("knows weekends and euro holidays", () => {
    for (const d of ["2026-12-05", "2026-12-25", "2026-12-26", "2026-04-03", "2026-04-06", "2026-05-01"]) expect(isBusinessDay(d)).toBe(false);
    expect(isBusinessDay("2026-12-07")).toBe(true);
    expect(isBusinessDay("2026-05-01", "USD")).toBe(true);
  });
  it("sends earlier over a holiday weekend, and flags a passed day", () => {
    expect(sendDay("2026-12-27", 1, "2026-12-07", "EUR")).toEqual({ date: "2026-12-23", late: false });
    expect(sendDay("2026-12-07", 1, "2026-12-07", "EUR")).toEqual({ date: "2026-12-07", late: true });
    expect(addMonths("2026-01-31", 1)).toBe("2026-02-28");
  });
});

describe("waterfall", () => {
  const history = [bill("a", "2026-09-15", "0.10"), bill("b", "2026-10-15", "0.10"), bill("c", "2026-11-15", "300.20")];
  const due = bill("d", "2026-12-01", "600.10", { vendorId: "v2", vendorName: "Other", dueDate: "2026-12-18", paymentStatus: "unpaid" });
  it("deducts cleared bills and renewals exactly and warns on breach", () => {
    const w = waterfall([...history, due], new Set(["d"]), set, "EUR", "2026-12-07");
    expect(w.events.map((e) => [e.date, e.kind, e.after])).toEqual([["2026-12-15", "renewal", "699.80"], ["2026-12-17", "bill", "99.70"]]);
    expect(w.safeToSpend).toBe("-100.30");
    expect(w.firstBreach?.invoiceId).toBe("d");
  });
  it("leaves held bills and paused subscriptions out", () => {
    const w = waterfall([...history, due], new Set(), set, "EUR", "2026-12-07", new Set(["v1|EUR"]));
    expect([w.safeToSpend, w.held, w.heldCount]).toEqual(["800.00", "600.10", 1]);
  });
  it("still deducts a bill marked paid after the balance was typed", () => {
    const w = waterfall([{ ...due, paymentStatus: "paid" }], new Set(), { ...set, pending: ["d"] }, "EUR", "2026-12-07");
    expect(w.safeToSpend).toBe("199.90");
  });
  it("does not count a renewal that is already an unpaid bill", () => {
    const w = waterfall([...history, bill("e", "2026-12-15", "300.20", { paymentStatus: "unpaid" })], new Set(["e"]), set, "EUR", "2026-12-07");
    expect(w.events.map((e) => e.kind)).toEqual(["bill"]);
    expect(cadences(history)[0].months).toBe(1);
  });
});

describe("batch intake", () => {
  const eml = 'From: a@acme.test\r\nSubject: Invoice\r\nMIME-Version: 1.0\r\nContent-Type: text/html\r\n\r\n<a href="https://acme.test/x?a=1&amp;b=2">Cancel subscription</a><a href="https://acme.test/account">My account</a><a href="https://acme.test/unsubscribe">Unsubscribe</a><a href="http://acme.test/cancel">x</a>';
  it("recognises pasted email source and pulls out its links", () => {
    expect(looksLikeEml(eml)).toBe(true);
    expect(looksLikeEml("Vendor: Acme\nFrom: January\nTotal: 5")).toBe(false);
    expect(parseEml(new TextEncoder().encode(eml).buffer as ArrayBuffer).links).toEqual([{ kind: "cancel", url: "https://acme.test/x?a=1&b=2" }, { kind: "portal", url: "https://acme.test/account" }]);
    expect(extractLinks("Opzeggen: https://acme.test/stop.", false)).toEqual([{ kind: "cancel", url: "https://acme.test/stop" }]);
  });
  it("skips only exact re-imports", () => {
    const a = bill("a", "2026-11-01", "10.00");
    expect(alreadyOnFile({ ...a, id: "z" }, [a])?.id).toBe("a");
    expect(alreadyOnFile({ ...a, id: "z", total: "10.01" }, [a])).toBeUndefined();
    expect(alreadyOnFile({ ...a, id: "z", date: "2026-11-02" }, [a])).toBeUndefined();
  });
});

describe("hygiene review", () => {
  const state = { ...createSeedState(), invoices: [bill("a", "2026-09-15", "10.00"), bill("b", "2026-10-15", "10.00"), bill("c", "2026-11-15", "12.00")], recovery: [], credits: [], contractRates: [] };
  state.settings = { ...state.settings, exceptions: [{ id: "x", vendorId: "v1", ruleId: "tax", reason: "", createdAt: "2026-01-01" }] };
  it("lists drift, subscriptions and stale rules, and hides checked items", () => {
    const items = hygieneItems(state, {}, emptyHygiene(), "2026-12-07");
    expect(items.map((i) => i.step)).toEqual([1, 2, 3]);
    const log = { ...emptyHygiene(), verified: { [items[2].key]: "2026-12-07" } };
    expect(hygieneItems(state, {}, log, "2026-12-08")).toHaveLength(2);
  });
  it("is due every 90 days and survives bad storage", () => {
    expect(reviewDue(parseHygiene("nonsense"), "2026-12-07")).toBe(true);
    expect(reviewDue({ ...emptyHygiene(), lastDone: "2026-10-01" }, "2026-12-07")).toBe(false);
  });
});

describe("reference vault", () => {
  const mem = new Map<string, string>();
  beforeEach(() => { mem.clear(); (globalThis as { window?: unknown }).window = { localStorage: { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) } }; deleteRefVault(); });
  it("stores only ciphertext and opens only with the passphrase", async () => {
    await expect(createRefVault("short")).rejects.toThrow();
    await createRefVault("orchid tractor velvet 91");
    await saveRef("v1", { accountId: "ACC-778899", supportPin: "4321" });
    await expect(saveRef("v1", { cancelUrl: "javascript:alert(1)" })).rejects.toThrow(/https/);
    expect(mem.get(REF_KEY)).not.toContain("ACC-778899");
    lockRefVault();
    expect(refView().entries).toBeNull();
    await expect(unlockRefVault("orchid tractor velvet 92")).rejects.toThrow();
    await unlockRefVault("orchid tractor velvet 91");
    expect(refFills(refView().entries!.v1)).toEqual({ "[account number]": "ACC-778899", "[klantnummer]": "ACC-778899" });
  }, 30_000);
});
