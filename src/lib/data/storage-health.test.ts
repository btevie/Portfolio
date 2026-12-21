import { beforeEach, describe, expect, it, vi } from "vitest";
import { assess, BLOCKED_MESSAGE, probeStorage, ensurePersistence, isQuotaError, noteWriteFailure, refreshStorageHealth, resetStorageHealthForTests, storageHealth } from "./storage-health";
import { mirrorFailed, reportMirror } from "./save-status";

beforeEach(() => { resetStorageHealthForTests(); reportMirror(true); });

describe("storage pressure", () => {
  it("recognises a full store however the browser words it", () => {
    expect(isQuotaError(Object.assign(new Error("x"), { name: "QuotaExceededError" }))).toBe(true);
    expect(isQuotaError({ name: "NS_ERROR_DOM_QUOTA_REACHED" })).toBe(true);
    expect(isQuotaError({ code: 22 })).toBe(true);
    expect(isQuotaError(new Error("The quota has been exceeded"))).toBe(true);
    expect(isQuotaError(new Error("denied"))).toBe(false);
    expect(isQuotaError(null)).toBe(false);
  });

  it("is quiet below 80%, advises export from 80% and is critical from 95%", () => {
    expect(assess({ usage: 79, quota: 100 })).toMatchObject({ level: "ok", exportAdvised: false, message: "" });
    expect(assess({ usage: 80, quota: 100 })).toMatchObject({ level: "tight", exportAdvised: true });
    expect(assess({ usage: 94.9, quota: 100 }).level).toBe("tight");
    expect(assess({ usage: 95, quota: 100 })).toMatchObject({ level: "critical", exportAdvised: true });
    expect(assess({ usage: 500, quota: 100 }).pct).toBe(100); // never above 100
  });

  it("does not guess when the browser gives no figures, and rejects nonsense", () => {
    expect(assess({})).toMatchObject({ level: "unknown", pct: null, exportAdvised: false });
    expect(assess({ usage: -5, quota: 0 })).toMatchObject({ level: "unknown", pct: null });
    expect(assess({ usage: NaN, quota: 100 }).level).toBe("unknown");
  });

  it("a refused write is critical on its own, whatever the estimate says", () => {
    const h = assess({ usage: 10, quota: 100, writeRefused: true });
    expect(h).toMatchObject({ level: "critical", exportAdvised: true });
    expect(h.message).toMatch(/refused a save/i);
  });

  it("mentions eviction risk only when the browser says the data is not protected", () => {
    expect(assess({ usage: 85, quota: 100, persisted: false }).message).toMatch(/clear this data/);
    expect(assess({ usage: 85, quota: 100, persisted: true }).message).not.toMatch(/clear this data/);
  });
});

describe("persistent storage", () => {
  const nav = (o: { persisted?: boolean | Error; persist?: boolean | Error }) => ({ storage: {
    persisted: async () => { if (o.persisted instanceof Error) throw o.persisted; return o.persisted ?? false; },
    persist: async () => { if (o.persist instanceof Error) throw o.persist; return o.persist ?? false; },
  } });
  it("asks once, and does not ask again when already granted", async () => {
    const persist = vi.fn(async () => true);
    expect(await ensurePersistence({ storage: { persisted: async () => true, persist } })).toBe("already");
    expect(persist).not.toHaveBeenCalled();
    expect(await ensurePersistence(nav({ persisted: false, persist: true }))).toBe("granted");
  });
  it("reports a refusal, a missing API and an error instead of ignoring them", async () => {
    expect(await ensurePersistence(nav({ persisted: false, persist: false }))).toBe("denied");
    expect(await ensurePersistence({})).toBe("unsupported");
    expect(await ensurePersistence(nav({ persist: new Error("boom") }))).toBe("error");
  });
});

describe("remembering a refused write", () => {
  it("shows it as critical, ignores other errors, and clears once the estimate shows room", async () => {
    const seen = vi.fn();
    expect(noteWriteFailure(new Error("network"))).toBe(false);
    expect(storageHealth().level).toBe("unknown");
    expect(noteWriteFailure({ name: "QuotaExceededError" })).toBe(true);
    expect(storageHealth()).toMatchObject({ level: "critical", writeRefused: true, exportAdvised: true });
    seen();
    await refreshStorageHealth({ storage: { estimate: async () => ({ usage: 50, quota: 100 }), persisted: async () => true } });
    expect(storageHealth()).toMatchObject({ level: "ok", writeRefused: false, exportAdvised: false });
  });
  it("keeps the warning when the estimate still says storage is nearly full", async () => {
    noteWriteFailure({ name: "QuotaExceededError" });
    await refreshStorageHealth({ storage: { estimate: async () => ({ usage: 97, quota: 100 }), persisted: async () => false } });
    expect(storageHealth()).toMatchObject({ level: "critical", writeRefused: true });
  });
});

describe("the second copy never fails silently", () => {
  it("a failed IndexedDB write sets the mirror warning and remembers a quota refusal", async () => {
    vi.useFakeTimers();
    vi.resetModules();
    const ls = new Map<string, string>();
    vi.stubGlobal("window", { localStorage: { getItem: (k: string) => ls.get(k) ?? null, setItem: (k: string, v: string) => void ls.set(k, v), removeItem: (k: string) => void ls.delete(k) } });
    vi.stubGlobal("navigator", {});
    vi.stubGlobal("indexedDB", { open() { const r: { error: Error; onerror?: () => void } = { error: Object.assign(new Error("full"), { name: "QuotaExceededError" }) }; setTimeout(() => r.onerror?.(), 0); return r; } });
    const mirror = await import("./idb-mirror");
    const status = await import("./save-status");
    const health = await import("./storage-health");
    expect(status.mirrorFailed()).toBe(false);
    mirror.mirrorSave("{}");
    await vi.advanceTimersByTimeAsync(700);
    expect(status.mirrorFailed()).toBe(true);
    expect(health.storageHealth()).toMatchObject({ level: "critical", writeRefused: true });
    vi.useRealTimers(); vi.unstubAllGlobals();
  });
  it("starts clear", () => { expect(mirrorFailed()).toBe(false); });
});

describe("storage probe", () => {
  it("is ok when a write and remove work", () => { const m = new Map<string, string>(); expect(probeStorage({ setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) })).toBe("ok"); expect(m.size).toBe(0); });
  it("is blocked when every write throws, full when it is a quota error", () => {
    expect(probeStorage({ setItem: () => { throw new DOMException("denied", "SecurityError"); }, removeItem: () => {} })).toBe("blocked");
    expect(probeStorage({ setItem: () => { throw Object.assign(new Error("x"), { name: "QuotaExceededError" }); }, removeItem: () => {} })).toBe("full");
    expect(BLOCKED_MESSAGE).toMatch(/private or restricted/);
  });
});
