import { describe, expect, it, vi } from "vitest";
import { assess } from "../data/storage-health";
import { assessMemory, BufferHold, createBatchGuard, judge, planChunks, readMemory, releaseBuffer, WORKING_FACTOR } from "./batch-guard";
import { expandBundle } from "./expand";

const MB = 1024 * 1024;
const okStorage = () => Promise.resolve(assess({ usage: 10, quota: 100 }));

describe("memory assessment", () => {
  it("grades the heap by percent and by what the next file needs", () => {
    expect(assessMemory({ used: 100 * MB, limit: 1000 * MB }).level).toBe("ok");
    expect(assessMemory({ used: 760 * MB, limit: 1000 * MB }).level).toBe("tight");
    expect(assessMemory({ used: 900 * MB, limit: 1000 * MB }).level).toBe("critical");
    expect(assessMemory({ used: 100 * MB, limit: 1000 * MB }, 100 * MB).level).toBe("ok");             // 100 + 3 x 100 = 400, under the 750 line
  });
  it("counts the working copy of an incoming file", () => {
    expect(assessMemory({ used: 500 * MB, limit: 1000 * MB }, 100 * MB).level).toBe("tight");           // 500 + 300 >= 750
    expect(assessMemory({ used: 500 * MB, limit: 1000 * MB }, (500 * MB) / WORKING_FACTOR + 1).level).toBe("critical");
  });
  it("is unknown without a reading, and cautious on a very small device", () => {
    expect(assessMemory({}).level).toBe("unknown");
    expect(assessMemory({ deviceGB: 1 }, 30 * MB).level).toBe("tight");
    expect(assessMemory({ deviceGB: 8 }, 30 * MB).level).toBe("unknown");
    expect(readMemory({}, {})).toEqual({ used: null, limit: null, deviceGB: null });
  });
});

describe("releasing buffers", () => {
  it("detaches a parsed buffer straight away and tolerates a second release", () => {
    const b = new ArrayBuffer(1024);
    expect(releaseBuffer(b)).toBe(1024);
    expect(b.byteLength).toBe(0);
    expect(releaseBuffer(b)).toBe(0);
    expect(releaseBuffer(null)).toBe(0);
  });
  it("tracks held bytes and the peak, and frees everything at once", () => {
    const h = new BufferHold(), a = new ArrayBuffer(100), b = new ArrayBuffer(50);
    h.hold("a", a); h.hold("b", b);
    expect([h.bytes, h.count, h.peak]).toEqual([150, 2, 150]);
    expect(h.release("a")).toBe(100);
    expect(h.bytes).toBe(50);
    expect(h.releaseAll()).toBe(50);
    expect([h.bytes, h.count, h.peak, b.byteLength]).toEqual([0, 0, 150, 0]);
  });
});

describe("chunk planning", () => {
  it("keeps order and respects both the byte and file limits", () => {
    expect(planChunks([10, 10, 10, 10], 25, 10)).toEqual([[0, 1], [2, 3]]);
    expect(planChunks([1, 1, 1, 1, 1], 100, 2)).toEqual([[0, 1], [2, 3], [4]]);
    expect(planChunks([500, 1, 1], 100)).toEqual([[0], [1, 2]]);   // an oversize file runs alone
    expect(planChunks([], 100)).toEqual([]);
  });
});

describe("the guard", () => {
  const mem = (used: number) => () => ({ used: used * MB, limit: 1000 * MB });
  it("waits while memory clears, then goes", async () => {
    const readings = [950, 950, 100]; const sleep = vi.fn((_ms: number) => Promise.resolve());
    const g = createBatchGuard({ memory: () => ({ used: readings.shift()! * MB, limit: 1000 * MB }), storage: okStorage, sleep, waitMs: 10 });
    const r = await g(MB);
    expect(r).toMatchObject({ ok: true, waits: 2 });
    expect(sleep.mock.calls.map((c) => c[0])).toEqual([10, 20]);   // growing pauses
  });
  it("stops cleanly when memory never clears", async () => {
    const r = await createBatchGuard({ memory: mem(960), storage: okStorage, sleep: () => Promise.resolve(), maxWaits: 2 })(MB);
    expect(r).toMatchObject({ ok: false, reason: "memory", waits: 2 });
  });
  it("stops at once when storage is full, so nothing already read is lost", async () => {
    const sleep = vi.fn((_ms: number) => Promise.resolve());
    const r = await createBatchGuard({ memory: mem(10), storage: () => Promise.resolve(assess({ usage: 99, quota: 100 })), sleep })(MB);
    expect(r).toMatchObject({ ok: false, reason: "storage", waits: 0 });
    expect(sleep).not.toHaveBeenCalled();
    expect(judge(assessMemory({}), assess({ writeRefused: true }), 0, 3).action).toBe("stop");
  });
  it("carries on with a note when storage is only tight, and survives a failing reading", async () => {
    const r = await createBatchGuard({ memory: mem(10), storage: () => Promise.resolve(assess({ usage: 85, quota: 100 })) })(MB);
    expect(r).toMatchObject({ ok: true });
    expect((r as { note?: string }).note).toMatch(/85%/);
    const broken = await createBatchGuard({ memory: () => { throw new Error("x"); }, storage: () => Promise.reject(new Error("y")) })(MB);
    expect(broken.ok).toBe(true);
  });
});

describe("a heavy multi-file run", () => {
  const csv = (name: string) => new File([`Date,Description,Amount\n2026-01-01,${name},1.00\n`], name, { type: "text/csv" });
  it("opens everything when the guard says go", async () => {
    const x = await expandBundle([csv("a.csv"), csv("b.csv")], { guard: createBatchGuard({ memory: () => ({}), storage: okStorage }) });
    expect(x.paused).toBeUndefined();
    expect(x.rejected).toEqual([]);
  });
  it("stops on pressure, reports every file it did not open, and keeps what it already read", async () => {
    let calls = 0;
    const guard = createBatchGuard({ memory: () => ({}), storage: () => Promise.resolve(calls++ < 1 ? assess({ usage: 10, quota: 100 }) : assess({ writeRefused: true })) });
    const x = await expandBundle([csv("a.csv"), csv("b.csv"), csv("c.csv")], { guard });
    expect(x.paused).toBe("storage");
    expect(x.rejected.map((r) => r.name).sort()).toEqual(["b.csv", "c.csv"]);
    expect(x.rejected.every((r) => /not opened/.test(r.reason))).toBe(true);
    expect(x.notes.join(" ")).toMatch(/storage is full/i);
    expect(x.files.length + x.texts.length + x.statements.length).toBeGreaterThan(0); // the first file was kept
  });
});
