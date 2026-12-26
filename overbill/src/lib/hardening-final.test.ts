import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanSavedMaps, analyzeCsv } from "./extraction/csv-map";
import { explainBadBackup } from "./import-check";
import { readWorkspace, workspaceFile } from "./guard/sovereignty";
import { createSeedState } from "./data/seed";
import { parseStoredState } from "./data/validate-state";
import { analyzeCsvOffThread, computeStats, reconIsHeavy, runReconOffThread } from "./compute-offthread";
import { runRecon } from "./recon";

afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });

const seed = () => JSON.parse(JSON.stringify(createSeedState())) as Record<string, unknown>;

describe("import errors say what is wrong", () => {
  it("accepts a real backup envelope's own state", () => { expect(parseStoredState(JSON.stringify(seed()))).not.toBeNull(); });
  it.each([
    ["", /empty/],
    ["not json at all", /not JSON/],
    ['{"version":1,"invoices":[', /damaged or incomplete/],
    ["[1,2]", /expected one object/],
    ['{"invoices":[]}', /no version/],
    ['{"version":9,"invoices":[]}', /newer version/],
    ['{"version":"x","invoices":[]}', /not one Overbill can read/],
    ['{"version":1,"invoices":{}}', /"invoices" part .* must be a list/],
    ['{"version":1,"settings":3,"invoices":[]}', /"settings"/],
    ['{"version":1}', /no invoices or vendors/],
  ])("%s", (raw, msg) => { expect(explainBadBackup(raw)).toMatch(msg); expect(explainBadBackup(raw)).toMatch(/Nothing was changed/); });
  it("names a wrong section of a workspace file and refuses it before anything is applied", () => {
    const good = JSON.parse(workspaceFile(seed() as never, { manual: [] })) as Record<string, unknown>;
    expect(readWorkspace(JSON.stringify(good))).not.toBeNull();
    const bad = JSON.stringify({ ...good, money: "oops" });
    expect(readWorkspace(bad)).toBeNull();
    expect(explainBadBackup(bad)).toMatch(/"money" part of that workspace file/);
    expect(explainBadBackup(JSON.stringify({ ...good, version: 9 }))).toMatch(/newer Overbill/);
    expect(explainBadBackup(JSON.stringify({ ...good, state: 4 }))).toMatch(/no invoice data/);
    expect(explainBadBackup(JSON.stringify({ ...good, leverage: [] }))).toMatch(/"leverage"/);
  });
});

describe("saved CSV column mappings are checked strictly", () => {
  it("keeps only known fields with short text names", () => {
    const out = cleanSavedMaps({ "a|b": { description: "item", evil: "x", quantity: 3, unit_price: "" }, "c": "str", "d": [1], "e": {} });
    expect(out).toEqual({ "a|b": { description: "item" } });
  });
  it("rejects non-objects and prototype tricks", () => {
    expect(cleanSavedMaps("x")).toEqual({});
    expect(cleanSavedMaps([1])).toEqual({});
    expect(cleanSavedMaps(JSON.parse('{"__proto__":{"description":"x"}}'))).toEqual({});
  });
  it("a remembered mapping passed in is used; a damaged one is ignored", () => {
    const text = "Supplier,Inv No,Date,Item,Qty,Price,Amount\nAcme,A-1,2026-11-01,Hosting,2,10.00,20.00";
    const first = analyzeCsv(text);
    const saved = { [first.signature]: { vendor_name: "supplier", invoice_number: "inv_no", date: "date", description: "item", quantity: "qty", unit_price: "price", line_total: "amount" } };
    expect(analyzeCsv(text, cleanSavedMaps(saved)).basis).toBe("remembered");
    expect(analyzeCsv(text, cleanSavedMaps({ [first.signature]: 7 })).basis).not.toBe("remembered");
  });
});

describe("heavy work runs in a worker, with the main thread as fallback", () => {
  const input = () => ({ state: { invoices: [], recovery: [] }, quotes: [], statements: [], holds: [], today: "2026-12-15" as const });
  it("falls back to the same answer when there is no Worker", async () => {
    const before = computeStats.fallback;
    expect(await runReconOffThread(input())).toEqual(runRecon(input()));
    expect(computeStats.fallback).toBe(before + 1);
  });
  it("small inputs are not worth a worker", () => { expect(reconIsHeavy(input())).toBe(false); });
  it("a worker that answers is used, and one that hangs is replaced by the fallback", async () => {
    vi.useFakeTimers();
    const made: { hang: boolean; terminate: ReturnType<typeof vi.fn>; onmessage: ((e: unknown) => void) | null }[] = [];
    class FakeWorker {
      terminate = vi.fn(); onmessage: ((e: unknown) => void) | null = null; onerror = null; hang: boolean;
      constructor() { this.hang = made.length === 0; made.push(this); }
      postMessage(m: { id: number }) { if (!this.hang) queueMicrotask(() => this.onmessage?.({ data: { id: m.id, ok: true, value: "from-worker" } })); }
    }
    vi.stubGlobal("window", {}); vi.stubGlobal("Worker", FakeWorker);
    const mod = await import("./compute-offthread");
    const hung = mod.runReconOffThread(input());
    await vi.advanceTimersByTimeAsync(mod.COMPUTE_TIMEOUT_MS + 10);
    expect(await hung).toEqual(runRecon(input()));
    expect(made[0].terminate).toHaveBeenCalled();
    expect(await mod.runReconOffThread(input())).toBe("from-worker");
    vi.useRealTimers();
  });
  it("a small CSV is analysed at once on the page", async () => {
    expect((await analyzeCsvOffThread("description,quantity,unit_price\nX,1,2")).status).toBe("ready");
  });
});

describe("sound and tactile cues honour calm and reduced motion", () => {
  const doc = (calm: boolean) => ({ documentElement: { dataset: calm ? { calm: "1" } : {} }, hidden: false });
  it("sound is allowed only when neither calm nor reduced motion is on", async () => {
    vi.stubGlobal("document", doc(false)); vi.stubGlobal("matchMedia", () => ({ matches: false }));
    const { soundAllowed } = await import("./sound");
    expect(soundAllowed()).toBe(true);
    vi.stubGlobal("matchMedia", () => ({ matches: true })); expect(soundAllowed()).toBe(false);
    vi.stubGlobal("matchMedia", () => ({ matches: false })); vi.stubGlobal("document", doc(true)); expect(soundAllowed()).toBe(false);
  });
  it("vibration stays off under reduced motion", async () => {
    const vibrate = vi.fn();
    vi.stubGlobal("window", {}); vi.stubGlobal("document", doc(false)); vi.stubGlobal("navigator", { vibrate });
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    const { triggerHaptic } = await import("./haptics");
    triggerHaptic("heavy"); expect(vibrate).not.toHaveBeenCalled();
    vi.stubGlobal("matchMedia", () => ({ matches: false })); triggerHaptic("heavy"); expect(vibrate).toHaveBeenCalled();
  });
});
