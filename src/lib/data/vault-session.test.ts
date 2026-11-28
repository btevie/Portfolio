import { beforeEach, describe, expect, it } from "vitest";
import { createSeedState } from "./seed";
import { auditAll } from "./selectors";
import { findingsCsv } from "../export-pack";
import { savingsReportHtml } from "../report";
import type { AppState } from "../types";

const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  const ls = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };
  (globalThis as unknown as { window: unknown }).window = { localStorage: ls };
});

describe("lock at rest", () => {
  it("encrypts the data, leaves no plaintext, refuses a wrong passphrase, and a locked app cannot overwrite it", async () => {
    const vault = await import("./vault-session");
    const { localRepository } = await import("./repository");
    const secret = "Dr Hidden Clinic secret-marker";
    const json = JSON.stringify({ note: secret });
    store.set("overbill:v1", json);

    await vault.enableVault("correct horse battery", json);
    expect(store.has("overbill:v1")).toBe(false);
    expect(store.get("overbill:vault")).toBeTruthy();
    expect(store.get("overbill:vault")).not.toContain("secret-marker");
    expect(vault.vaultEnabled()).toBe(true);
    expect(vault.isLocked()).toBe(false);

    vault.lockVault();
    expect(vault.isLocked()).toBe(true);
    const sealedBefore = store.get("overbill:vault");
    expect(localRepository.save(createSeedState())).toBe(true); // a locked app saves nothing
    await vault.flushSeal();
    expect(store.get("overbill:vault")).toBe(sealedBefore);
    expect(store.has("overbill:v1")).toBe(false);
    expect(localRepository.load()).toBeNull();

    await expect(vault.unlockVault("not the passphrase")).rejects.toThrow(/Wrong passphrase/);
    expect(vault.isLocked()).toBe(true);
    expect(await vault.unlockVault("correct horse battery")).toBe(json);
    expect(vault.isLocked()).toBe(false);
  });

  it("saves while unlocked, reads the latest back, and turning it off restores the plain copy", async () => {
    const vault = await import("./vault-session");
    const { localRepository } = await import("./repository");
    await vault.enableVault("correct horse battery", "{}");
    const state: AppState = { ...createSeedState(), user: { id: "u", name: "Edited", email: "e@x.test", company: "c" } };
    localRepository.save(state);
    await vault.flushSeal();
    vault.lockVault();
    const back = JSON.parse(await vault.unlockVault("correct horse battery"));
    expect(back.user.name).toBe("Edited");
    await vault.disableVault(JSON.stringify(back));
    expect(vault.vaultEnabled()).toBe(false);
    expect(JSON.parse(store.get("overbill:v1")!).user.name).toBe("Edited");
  });

  it("insists on a long enough passphrase and does not touch the data when it fails", async () => {
    const vault = await import("./vault-session");
    store.set("overbill:v1", "{}");
    await expect(vault.enableVault("short", "{}")).rejects.toThrow(/at least/);
    expect(store.get("overbill:v1")).toBe("{}");
    expect(vault.vaultEnabled()).toBe(false);
  });
});

describe("medical bills in exports", () => {
  const base = createSeedState();
  const target = base.invoices.find((i) => !i.isCredit && auditAll(base)[i.id].findings.length > 0)!;
  const state: AppState = { ...base, invoices: base.invoices.map((i) => (i.id === target.id ? { ...i, medical: true } : i)), recovery: [{ id: "r1", vendorId: target.vendorId, vendorName: "Secret Hospital", invoiceId: target.id, title: "Secret procedure", amount: "10.00", currency: target.currency, status: "disputed", notes: "", createdAt: "2026-11-01", updatedAt: "2026-11-01" }] };
  it("are left out of the findings export unless the person opts in", () => {
    const audits = auditAll(state);
    const without = findingsCsv(state, audits);
    expect(without.csv).not.toContain(target.number);
    expect(without.medicalLeftOut).toBeGreaterThan(0);
    expect(findingsCsv(state, audits, { includeMedical: true }).csv).toContain(target.number);
  });
  it("never name the provider or the case in the savings report", () => {
    const html = savingsReportHtml(state, auditAll(state));
    expect(html).not.toContain("Secret Hospital");
    expect(html).not.toContain("Secret procedure");
    expect(html).toContain("Medical provider");
  });
});
