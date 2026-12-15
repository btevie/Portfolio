import { describe, expect, it } from "vitest";
import { createSeedState } from "../data/seed";
import type { AppState } from "../types";
import { blankState, canSwitch, createWorkspace, deleteWorkspace, readRegistry, renameWorkspace, switchWorkspace, activeWorkspace, type KeyStore } from "./workspaces";

function store(limit = Infinity): KeyStore & { map: Map<string, string> } {
  const map = new Map<string, string>();
  const size = () => [...map].reduce((a, [k, v]) => a + k.length + v.length, 0);
  return { map, get length() { return map.size; }, key: (i) => [...map.keys()][i] ?? null, getItem: (k) => map.get(k) ?? null, removeItem: (k) => void map.delete(k),
    setItem(k, v) { const old = map.get(k) ?? ""; if (size() - old.length + v.length > limit) throw new Error("QuotaExceededError"); map.set(k, v); } };
}
const blank = (info: { currency: string }, cur: AppState | null) => JSON.stringify(blankState(cur ?? createSeedState(), info.currency));
const books = (s: ReturnType<typeof store>) => JSON.parse(s.getItem("overbill:v1")!) as AppState;

function seeded() {
  const s = store();
  s.setItem("overbill:v1", JSON.stringify({ ...createSeedState(), vendors: [{ id: "mine" }] }));
  s.setItem("overbill:money:v1", "{\"jars\":1}");
  s.setItem("overbill:theme", "dark");
  return s;
}

describe("registry", () => {
  it("starts with one workspace and survives garbage", () => {
    const s = store();
    expect(readRegistry(s).list.map((w) => w.id)).toEqual(["main"]);
    s.setItem("overbill:ws-registry", "{broken");
    expect(readRegistry(s).active).toBe("main");
  });
  it("creates workspaces with unique ids and names, and limits", () => {
    const s = store();
    const a = createWorkspace(s, { name: "Acme BV", kind: "client", currency: "EUR" }, "2026-12-01");
    const b = createWorkspace(s, { name: "Acme  Group", kind: "client", currency: "USD" }, "2026-12-01");
    expect(a).toMatchObject({ ok: true, id: "acme-bv" });
    expect(b).toMatchObject({ ok: true });
    expect(createWorkspace(s, { name: "acme bv", kind: "client", currency: "EUR" }, "x")).toMatchObject({ ok: false });
    expect(createWorkspace(s, { name: " ", kind: "client", currency: "EUR" }, "x")).toMatchObject({ ok: false });
    expect(createWorkspace(s, { name: "X", kind: "client", currency: "euro" }, "x")).toMatchObject({ ok: false });
  });
});

describe("isolation", () => {
  it("a new workspace is empty, in its own currency, and sees nothing of the first", () => {
    const s = seeded();
    const { id } = createWorkspace(s, { name: "Client A", kind: "client", currency: "GBP" }, "2026-12-01") as { id: string };
    expect(switchWorkspace(s, id, blank)).toMatchObject({ ok: true });
    const a = books(s);
    expect(a.invoices).toEqual([]); expect(a.vendors).toEqual([]);
    expect(a.settings.currency).toBe("GBP");
    expect(s.getItem("overbill:money:v1")).toBeNull();
    expect(activeWorkspace(s).id).toBe(id);
  });
  it("writes in one workspace never show up in another, and come back intact", () => {
    const s = seeded();
    const { id } = createWorkspace(s, { name: "Client A", kind: "client", currency: "GBP" }, "x") as { id: string };
    switchWorkspace(s, id, blank);
    s.setItem("overbill:v1", JSON.stringify({ ...books(s), vendors: [{ id: "clientvendor" }] }));
    s.setItem("overbill:subs:v1", "client-subs");
    switchWorkspace(s, "main", blank);
    expect(books(s).vendors).toEqual([{ id: "mine" }]);
    expect(s.getItem("overbill:subs:v1")).toBeNull();
    expect(s.getItem("overbill:money:v1")).toBe("{\"jars\":1}");
    switchWorkspace(s, id, blank);
    expect(books(s).vendors).toEqual([{ id: "clientvendor" }]);
    expect(books(s).settings.currency).toBe("GBP");
    expect(s.getItem("overbill:subs:v1")).toBe("client-subs");
    expect(s.getItem("overbill:money:v1")).toBeNull();
  });
  it("browser-wide choices (theme) stay put, and parked data is namespaced", () => {
    const s = seeded();
    const { id } = createWorkspace(s, { name: "B", kind: "business", currency: "EUR" }, "x") as { id: string };
    switchWorkspace(s, id, blank);
    expect(s.getItem("overbill:theme")).toBe("dark");
    expect([...s.map.keys()].filter((k) => k.startsWith("overbill-ws:main:"))).toContain("overbill-ws:main:overbill:v1");
  });
  it("three workspaces round-trip with no cross-talk", () => {
    const s = seeded();
    const ids = ["A", "B"].map((n) => (createWorkspace(s, { name: n, kind: "client", currency: n === "A" ? "USD" : "SEK" }, "x") as { id: string }).id);
    for (const id of ids) { switchWorkspace(s, id, blank); s.setItem("overbill:v1", JSON.stringify({ ...books(s), user: { ...books(s).user, name: `owner-${id}` } })); }
    for (const id of [...ids, "main", ids[0]]) { switchWorkspace(s, id, blank); expect(books(s).user.name).toBe(id === "main" ? "Demo User" : `owner-${id}`); }
    expect(books(s).settings.currency).toBe("USD");
  });
});

describe("safety", () => {
  it("refuses while the lock is on or the data is in the large store", () => {
    const s = seeded(); s.setItem("overbill:vault", "sealed");
    const { id } = createWorkspace(s, { name: "A", kind: "client", currency: "EUR" }, "x") as { id: string };
    expect(switchWorkspace(s, id, blank)).toMatchObject({ ok: false, error: expect.stringMatching(/lock/) });
    s.removeItem("overbill:vault"); s.setItem("overbill:big", "1");
    expect(canSwitch(s)).toMatch(/outgrown/);
    expect(activeWorkspace(s).id).toBe("main");
  });
  it("a full disk during a switch changes nothing", () => {
    const s = store(900);
    s.setItem("overbill:v1", "x".repeat(300));
    const { id } = createWorkspace(s, { name: "A", kind: "client", currency: "EUR" }, "x") as { id: string };
    s.setItem("overbill:money:v1", "y".repeat(250));
    const before = new Map(s.map);
    const r = switchWorkspace(s, id, () => "z".repeat(2000));
    expect(r).toMatchObject({ ok: false });
    expect(new Map([...s.map].filter(([k]) => !k.startsWith("overbill-ws:")))).toEqual(new Map([...before]));
    expect(activeWorkspace(s).id).toBe("main");
  });
  it("switching to the current or an unknown workspace is harmless", () => {
    const s = seeded();
    expect(switchWorkspace(s, "main", blank)).toEqual({ ok: true, moved: 0 });
    expect(switchWorkspace(s, "nope", blank)).toMatchObject({ ok: false });
  });
  it("deleting removes the parked data, never the active workspace", () => {
    const s = seeded();
    const { id } = createWorkspace(s, { name: "A", kind: "client", currency: "EUR" }, "x") as { id: string };
    switchWorkspace(s, id, blank);
    expect(deleteWorkspace(s, id)).toMatchObject({ ok: false });
    expect(deleteWorkspace(s, "main")).toMatchObject({ ok: true });
    expect([...s.map.keys()].some((k) => k.startsWith("overbill-ws:main:"))).toBe(false);
    expect(readRegistry(s).list.map((w) => w.id)).toEqual([id]);
  });
  it("renames without clashing", () => {
    const s = store();
    createWorkspace(s, { name: "A", kind: "client", currency: "EUR" }, "x");
    expect(renameWorkspace(s, "a", "My books")).toMatchObject({ ok: false });
    expect(renameWorkspace(s, "a", "Alpha")).toMatchObject({ ok: true });
    expect(readRegistry(s).list.map((w) => w.name)).toEqual(["My books", "Alpha"]);
  });
});
