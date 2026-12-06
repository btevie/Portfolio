import { beforeEach, describe, expect, it, vi } from "vitest";
import { createSeedState } from "./seed";

const store = new Map<string, string>();
beforeEach(() => {
  vi.resetModules();
  vi.unstubAllGlobals();
  store.clear();
  vi.stubGlobal("window", { localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) } });
});

describe("backup export -> clear -> restore", () => {
  it("restores every record and exact-cent amount", async () => {
    const { localRepository } = await import("./repository");
    const state = createSeedState();
    expect(localRepository.save(state)).toBe(true);
    const backup = store.get("overbill:v1")!; // what "Download backup" exports
    localRepository.clear();
    expect(localRepository.load()).toBeNull();
    store.set("overbill:v1", backup); // restore
    const back = localRepository.load()!;
    expect(back.dropped).toBe(0);
    const byId = <T extends { id: string }>(a: T[]) => [...a].sort((x, y) => x.id.localeCompare(y.id));
    const want = JSON.parse(JSON.stringify(state));
    // Cases may come back in a different order (validation groups them); nothing may be lost or changed.
    expect({ ...back.state, recovery: byId(back.state.recovery) }).toEqual({ ...want, recovery: byId(want.recovery) });
    expect(back.state.invoices.map((i) => i.total)).toEqual(state.invoices.map((i) => i.total));
  });
});
