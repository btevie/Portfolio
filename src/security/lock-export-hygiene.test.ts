import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSeedState } from "../lib/data/seed";
import type { AppState, Invoice } from "../lib/types";
import { exportWarning, scanSensitive } from "./export-guard";

const MARKER = "Dr-Hidden-Clinic-marker-91827";
const IBAN = "NL91 ABNA 0417 1643 00", IBAN2 = "DE89 3704 0044 0532 0130 00";
const bill = (id: string, o: Partial<Invoice> = {}): Invoice => ({ id, vendorId: "v", vendorName: "Acme", number: `A-${id}`, date: "2026-10-05", dueDate: "2026-10-30", currency: "EUR", lineItems: [], subtotal: "100.00", discounts: "0.00", fees: "0.00", taxAmount: "0.00", total: "100.00", paymentStatus: "unpaid", source: "upload", createdAt: 1, ...o });
const withInvoices = (invoices: Invoice[]): AppState => ({ ...createSeedState(), invoices });

describe("export warnings", () => {
  const text = `Pay to ${IBAN}, again ${IBAN}, and ${IBAN2}. Contact a@x.test or A@X.test or b@x.test. Call +31 20 123 4567.`;
  it("counts what is really in the file, once per distinct account, address and number", () => {
    expect(scanSensitive(text)).toMatchObject({ accounts: 2, emails: 2, phones: 1 });
    expect(scanSensitive("nothing personal here")).toEqual({ accounts: 0, emails: 0, phones: 0, medicalBills: 0 });
  });
  it("a plain backup warns, in plain words, and names what it holds", () => {
    const w = exportWarning("backup", text, withInvoices([bill("a", { medical: true })]));
    expect(w.warn).toBe(true);
    expect(w.title).toMatch(/not encrypted/);
    expect(w.lines[0]).toMatch(/2 bank account numbers/);
    expect(w.lines[0]).toMatch(/1 medical bill \(health information\)/);
    expect(w.lines[1]).toMatch(/encrypted backup/);
  });
  it("an encrypted backup does not warn", () => {
    expect(exportWarning("backup", text, withInvoices([bill("a", { medical: true })]), { encrypted: true }).warn).toBe(false);
  });
  it("a masked share does not warn, but an unmasked one does", () => {
    const state = withInvoices([bill("a")]);
    expect(exportWarning("findings", "vendor,total\nAcme,100", state, { redacted: false }).warn).toBe(false); // nothing sensitive in it
    expect(exportWarning("findings", text, state, { redacted: true }).warn).toBe(false);
    const w = exportWarning("findings", text, state, { redacted: false });
    expect(w.warn).toBe(true);
    expect(w.title).toMatch(/not masked/);
  });
  it("a backup is never treated as masked, so it warns even if a redaction flag is set", () => {
    expect(exportWarning("backup", text, withInvoices([]), { redacted: true }).warn).toBe(true);
  });
  it("medical bills only warn on a share when they were included", () => {
    const state = withInvoices([bill("a", { medical: true })]);
    expect(exportWarning("findings", "x", state, { redacted: true, includeMedical: false }).warn).toBe(false);
    expect(exportWarning("findings", "x", state, { redacted: true, includeMedical: true }).warn).toBe(true);
  });
});

describe("locking clears decrypted data from memory", () => {
  beforeEach(() => { vi.resetModules(); });
  afterEach(() => { vi.unstubAllGlobals(); });
  it("drops the offered Undo (a whole decrypted copy) and the in-memory state when the repository is swapped", async () => {
    const events: string[] = [];
    vi.stubGlobal("window", { dispatchEvent: (e: Event) => { events.push(e.type); return true; }, addEventListener() {}, removeEventListener() {}, localStorage: { getItem: () => null, setItem() {}, removeItem() {} } });
    vi.stubGlobal("document", { addEventListener() {}, visibilityState: "visible" });
    const secret = withInvoices([bill("a", { vendorName: MARKER })]);
    const mem = (s: AppState | null) => ({ load: () => (s ? { state: s, dropped: 0 } : null), save: () => true, clear() {} });
    const store = await import("../lib/data/store");
    store.setRepository(mem(secret));
    expect(store.getSnapshotState().invoices[0].vendorName).toBe(MARKER);
    expect(store.actions.voidInvoice("a", "2026-11-01")).toBeNull();
    expect(events).toContain("overbill:undo"); // an Undo is on offer: it holds the decrypted state
    events.length = 0;
    store.setRepository(mem(null)); // what locking does
    expect(events).toContain("overbill:undo-stale"); // the offer is withdrawn, so its copy is released
    expect(JSON.stringify(store.getSnapshotState())).not.toContain(MARKER);
  });
});

describe("the lock leaves nothing readable in browser storage", () => {
  const store = new Map<string, string>();
  beforeEach(() => {
    vi.resetModules(); store.clear();
    vi.stubGlobal("window", { localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k), get length() { return store.size; }, key: (i: number) => [...store.keys()][i] ?? null } });
  });
  afterEach(() => { vi.unstubAllGlobals(); });
  const readable = () => [...store.entries()].filter(([, v]) => v.includes(MARKER)).map(([k]) => k);
  it("sealing removes the live copy, the rolling snapshots and the quarantined copy, and no key or passphrase is stored", async () => {
    const vault = await import("../lib/data/vault-session");
    const json = JSON.stringify({ note: MARKER });
    store.set("overbill:v1", json);
    store.set("overbill:rolling", JSON.stringify([{ id: "1", at: "x", label: "y", raw: json }]));
    store.set("overbill:corrupt", json);
    store.set("overbill:snapshot", JSON.stringify({ raw: json }));
    expect(readable().sort()).toEqual(["overbill:corrupt", "overbill:rolling", "overbill:snapshot", "overbill:v1"]);
    await vault.enableVault("correct horse battery", json);
    expect(readable()).toEqual([]);
    for (const v of store.values()) expect(v).not.toContain("correct horse battery");
    expect([...store.keys()].some((k) => /key|secret|passphrase/i.test(k) && k !== "overbill:vault")).toBe(false);
  });
  it("a side store written while unlocked is sealed, and is unreadable once locked", async () => {
    const vault = await import("../lib/data/vault-session");
    await vault.enableVault("correct horse battery", "{}");
    await vault.sealSide("goals", JSON.stringify({ note: MARKER }));
    expect(readable()).toEqual([]);
    expect(store.get("overbill:vault-side:goals")).toBeTruthy();
    expect(await vault.openSide("goals")).toContain(MARKER);
    vault.lockVault();
    await expect(vault.openSide("goals")).rejects.toThrow(/locked/);
    await expect(vault.sealSide("goals", "{}")).rejects.toThrow(/locked/);
    expect(vault.isUnlocked()).toBe(false);
  });
  it("a decryption that finishes after the lock closed never hands plaintext back", async () => {
    const vault = await import("../lib/data/vault-session");
    await vault.enableVault("correct horse battery", "{}");
    await vault.sealSide("goals", JSON.stringify({ note: MARKER }));
    const pending = vault.openSide("goals");
    vault.lockVault();
    await expect(pending).rejects.toThrow(/locked/);
  });
});
