/* eslint-disable @typescript-eslint/no-explicit-any -- tests feed deliberately malformed data */
import { beforeEach, describe, expect, it, vi } from "vitest";
vi.setConfig({ testTimeout: 90000 });

const ls = new Map<string, string>();
const handlers: Record<string, ((e: any) => void)[]> = {};
const doc = { visibilityState: "visible", addEventListener: (t: string, f: any) => (handlers["doc:" + t] ??= []).push(f) };
const fire = (t: string, e: any = {}) => (handlers[t] ?? []).forEach((f) => f(e));
beforeEach(() => {
  vi.doUnmock("./idb-mirror"); vi.resetModules(); ls.clear(); for (const k of Object.keys(handlers)) delete handlers[k];
  const w: any = {
    localStorage: { getItem: (k: string) => ls.get(k) ?? null, setItem: (k: string, v: string) => void ls.set(k, v), removeItem: (k: string) => void ls.delete(k), get length() { return ls.size; }, key: (i: number) => [...ls.keys()][i] ?? null },
    addEventListener: (t: string, f: any) => (handlers[t] ??= []).push(f), removeEventListener() {}, dispatchEvent() { return true; },
  };
  // Object.keys(localStorage) is used for side names; make keys enumerable via proxy
  w.localStorage = new Proxy(w.localStorage, { ownKeys: () => [...ls.keys()], getOwnPropertyDescriptor: (_t, k) => ls.has(k as string) ? { enumerable: true, configurable: true, value: ls.get(k as string) } : undefined });
  (globalThis as any).window = w; (globalThis as any).document = doc; doc.visibilityState = "visible";
});

async function boot() {
  const { createSeedState } = await import("./seed");
  const seed = createSeedState();
  ls.set("overbill:v1", JSON.stringify(seed));
  const store = await import("./store");
  const repo = await import("./repository");
  (store as any).getState?.();
  return { store, repo, seed };
}
const read = () => ls.get("overbill:v1") ?? "";

describe("S2 disableVault then edit", () => {
  it("edit after disabling the lock is saved, not parked in conflict", async () => {
    const { store } = await boot();
    const vault = await import("./vault-session");
    const st = store as any;
    st.actions.updateSettings({}); st.flushSave();
    await vault.enableVault("correct horse battery", read());
    st.actions.updateUser({ name: "Sealed edit" }); st.flushSave(); await vault.flushSeal();
    vault.lockVault(); const live = await vault.unlockVault("correct horse battery"); // exact JSON the app sealed
    await vault.disableVault(live);
    st.actions.updateUser({ name: "After disable" });
    st.flushSave();
    expect((st.tabConflict?.() ?? null)).toBeNull();
    expect(JSON.parse(read()).user.name).toBe("After disable");
  });
});

describe("S5 pagehide with other-tab change", () => {
  it("unsaved edits are persisted somewhere after hidden flush", async () => {
    const { store, seed } = await boot();
    store.actions.updateUser({ name: "Mine unsaved" }); // dirty, timer pending
    ls.set("overbill:v1", JSON.stringify({ ...seed, user: { ...seed.user, name: "Other tab" } })); // other tab saved
    doc.visibilityState = "hidden"; fire("doc:visibilitychange");
    expect([...ls.values()].some((v) => v.includes("Mine unsaved"))).toBe(true);
  });
});

describe("S3 pointer identity", () => {
  it("sealed pointer in IDB mode is byte-identical on every save", async () => {
    const vault = await import("./vault-session");
    const kv = new Map<string, unknown>();
    // minimal indexedDB stub is hard; instead force inIdb path via inline-limit 1 and stub idb-mirror
    vi.doMock("./idb-mirror", () => ({ kvDelete: async () => {}, kvGet: async (k: string) => kv.get(k), kvSet: async (k: string, v: unknown) => void kv.set(k, v), mirrorClear: async () => true, mirrorSave: () => {} }));
    vi.resetModules();
    ls.set("overbill:vault-inline-limit", "1");
    const v2 = await import("./vault-session");
    await v2.enableVault("correct horse battery", "{}");
    const p1 = ls.get("overbill:vault");
    await (v2 as any).flushSeal();
    const { localRepository } = await import("./repository");
    localRepository.save({ a: 1 } as any); await v2.flushSeal();
    const p2 = ls.get("overbill:vault");
    localRepository.save({ a: 2 } as any); await v2.flushSeal();
    const p3 = ls.get("overbill:vault");
    expect(JSON.parse(p3!).inIdb).toBe(true);
    // storage-event guard fires only if oldValue !== newValue
    expect(p2 === p3).toBe(false); // FAILS if pointer identical => guard cannot trigger
    void vault;
  });
});

describe("S4 lockVault on storage event drops pending seal", () => {
  it("tells the person when a pending edit is dropped", async () => {
    const toast = await import("../toast");
    const seen: string[] = [];
    (globalThis as any).window.dispatchEvent = (e: any) => { if (e?.detail?.message) seen.push(e.detail.message); return true; };
    (globalThis as any).CustomEvent ??= class { detail: unknown; constructor(_t: string, i: { detail: unknown }) { this.detail = i.detail; } };
    void toast;
    const vault = await import("./vault-session");
    const { localRepository } = await import("./repository");
    await vault.enableVault("correct horse battery", "{}");
    localRepository.save({ marker: "pending-edit" } as any); // debounced seal pending
    const old = ls.get("overbill:vault")!;
    fire("storage", { key: "overbill:vault", oldValue: old, newValue: old + " " });
    expect(vault.isLocked()).toBe(true);
    expect(seen.some((m) => /another tab/i.test(m))).toBe(true);
  });
});

describe("S1 big-data change with failing hydrate", () => {
  it("dirty edits remain saveable or conflicted when hydrate rejects", async () => {
    const unhandled: unknown[] = []; const h = (e: unknown) => unhandled.push(e); process.on("unhandledRejection", h);
    const { store, repo } = await boot();
    (await import("./entity-store")).markLoaded();
    const save = vi.spyOn(repo.localRepository, "save");
    store.actions.updateUser({ name: "Mine unsaved" }); // dirty
    ls.set("overbill:big", "1"); // indexedDB undefined => hydrateStore rejects
    const ch = new BroadcastChannel("overbill-big"); ch.postMessage("saved");
    await new Promise((r) => setTimeout(r, 300)); ch.close();
    process.off("unhandledRejection", h);
    store.flushSave();
    const conflict = !!(store as any).tabConflict?.();
    expect(save.mock.calls.length > 0 || conflict).toBe(true);
  });
});

describe("S6 backup after deleting last real bill", () => {
  it("backup file is refreshed to exclude the deleted bill", async () => {
    const written: string[] = [];
    const handle = { name: "b.json", queryPermission: async () => "granted", createWritable: async () => ({ write: async (d: string) => void written.push(d), close: async () => {} }) };
    vi.doMock("./idb-mirror", () => ({ kvDelete: async () => {}, kvGet: async () => handle, kvSet: async () => {}, mirrorClear: async () => true, mirrorSave: () => {} }));
    vi.resetModules();
    const { createSeedState } = await import("./seed");
    const seed = createSeedState();
    const real = { ...seed.invoices[0], id: "real-1", source: "upload" } as any;
    ls.set("overbill:v1", JSON.stringify({ ...seed, invoices: [real] }));
    const store = await import("./store");
    const { writeBackupFile } = await import("../file-backup");
    await writeBackupFile(JSON.stringify(store.getSnapshotState()));
    expect(written.length).toBe(1);
    store.actions.deleteInvoice("real-1");
    const after = JSON.stringify(store.getSnapshotState());
    expect(JSON.parse(after).invoices.some((i: any) => i.id === "real-1")).toBe(false);
    await writeBackupFile(after);
    expect(written.length).toBe(2); // refreshed
  });
});
