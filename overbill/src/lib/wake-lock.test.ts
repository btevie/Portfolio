import { describe, expect, it } from "vitest";
import { keepAwake } from "./wake-lock";

function fake() {
  const listeners = new Map<string, () => void>();
  const doc = { visibilityState: "visible" as string, addEventListener: (t: string, cb: () => void) => { listeners.set(t, cb); }, removeEventListener: (t: string) => { listeners.delete(t); } };
  let requests = 0, releases = 0;
  const nav = { wakeLock: { request: async () => { requests++; const cbs: Record<string, () => void> = {}; return { release: async () => { releases++; cbs.release?.(); }, addEventListener: (t: string, cb: () => void) => { cbs[t] = cb; } }; } } };
  return { doc, nav, listeners, counts: () => ({ requests, releases }) };
}
const tick = () => new Promise((r) => setTimeout(r, 0));

describe("keepAwake", () => {
  it("does nothing, safely, where there is no wake lock", () => {
    expect(() => keepAwake(undefined, undefined)()).not.toThrow();
    expect(() => keepAwake({}, fake().doc)()).not.toThrow();
  });
  it("asks again when the page comes back, and lets go on stop", async () => {
    const f = fake();
    const stop = keepAwake(f.nav, f.doc);
    await tick();
    expect(f.counts().requests).toBe(1);
    f.doc.visibilityState = "hidden"; f.listeners.get("visibilitychange")!();
    await tick();
    expect(f.counts().requests).toBe(1);
    f.doc.visibilityState = "visible"; f.listeners.get("visibilitychange")!();
    await tick();
    expect(f.counts().requests).toBe(2);
    stop();
    await tick();
    expect(f.counts().releases).toBeGreaterThanOrEqual(1);
    expect(f.listeners.size).toBe(0);
  });
  it("survives a refused request", async () => {
    const f = fake();
    const stop = keepAwake({ wakeLock: { request: async () => { throw new Error("NotAllowedError"); } } }, f.doc);
    await tick();
    expect(stop).not.toThrow();
  });
});
