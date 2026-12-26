import { beforeEach, describe, expect, it, vi } from "vitest";
import { createSeedState } from "./seed";

const store = new Map<string, string>();
/** Stands in for data too big for localStorage: the plain copy never fits. */
let plainFits = true;
beforeEach(() => {
  vi.resetModules();
  vi.unstubAllGlobals();
  store.clear();
  plainFits = true;
  const ls = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { if (k === "overbill:v1" && !plainFits) throw new Error("QuotaExceededError"); store.set(k, v); },
    removeItem: (k: string) => void store.delete(k),
  };
  vi.stubGlobal("window", { localStorage: ls });
});

/** Just enough IndexedDB for the record store: every write commits. */
function workingIndexedDB() {
  const db = {
    close() {},
    objectStoreNames: { contains: () => true },
    transaction() {
      const t: { oncomplete?: () => void; objectStore: () => object } = { objectStore: () => ({ put() {}, delete() {}, clear() {} }) };
      setTimeout(() => t.oncomplete?.(), 0);
      return t;
    },
  };
  return { open() { const r: { result: typeof db; onsuccess?: () => void } = { result: db }; setTimeout(() => r.onsuccess?.(), 0); return r; } };
}
const brokenIndexedDB = () => ({ open() { const r: { error: Error; onerror?: () => void } = { error: new Error("no room") }; setTimeout(() => r.onerror?.(), 0); return r; } });

describe("large data", () => {
  it("keeps the locked copy when turning the lock off cannot write the data back", async () => {
    const vault = await import("./vault-session");
    const json = JSON.stringify(createSeedState());
    await vault.enableVault("correct horse battery", json);
    const sealed = store.get("overbill:vault");
    plainFits = false;
    vi.stubGlobal("indexedDB", brokenIndexedDB());

    await expect(vault.disableVault(json)).rejects.toThrow();
    expect(store.get("overbill:vault")).toBe(sealed);
    expect(store.has("overbill:big")).toBe(false);
    expect(vault.isLocked()).toBe(false);
  });

  it("keeps saving after the lock is turned off", async () => {
    const vault = await import("./vault-session");
    const repo = await import("./repository");
    const json = JSON.stringify(createSeedState());
    await vault.enableVault("correct horse battery", json);
    plainFits = false;
    vi.stubGlobal("indexedDB", workingIndexedDB());

    await vault.disableVault(json);
    expect(store.get("overbill:big")).toBe("1");
    expect(repo.needsHydration()).toBe(false); // otherwise every later save is silently skipped
  });

  it("keeps the localStorage copy when moving to IndexedDB fails", async () => {
    const repo = await import("./repository");
    store.set("overbill:v1", "older copy");
    store.set("overbill:big-limit", "1");
    vi.stubGlobal("indexedDB", brokenIndexedDB());

    repo.localRepository.save(createSeedState());
    await new Promise((r) => setTimeout(r, 50));
    expect(store.get("overbill:v1")).toBe("older copy");
    expect(store.has("overbill:big")).toBe(false);
  });
});

describe("failed saves", () => {
  it("reports a large-data save that fails later", async () => {
    const repo = await import("./repository");
    const status = await import("./save-status");
    store.set("overbill:big-limit", "1");
    vi.stubGlobal("indexedDB", brokenIndexedDB());

    repo.localRepository.save(createSeedState());
    await new Promise((r) => setTimeout(r, 50));
    expect(status.saveBroken()).toBe(true);
  });

  it("does not write over older data when its upgrade backup cannot be saved", async () => {
    const repo = await import("./repository");
    const status = await import("./save-status");
    const snapshot = await import("./snapshot");
    const older = "older copy";
    store.set("overbill:v1", older);
    const ls = (window as unknown as { localStorage: Storage }).localStorage;
    const set = ls.setItem;
    ls.setItem = (k: string, v: string) => { if (k === "overbill:snapshot") throw new Error("QuotaExceededError"); set(k, v); };
    vi.stubGlobal("indexedDB", brokenIndexedDB());

    await snapshot.guardUpgrade(older, 1);
    repo.localRepository.save(createSeedState());
    await new Promise((r) => setTimeout(r, 50));
    expect(store.get("overbill:v1")).toBe(older);
    expect(status.saveBroken()).toBe(true);
  });
});
