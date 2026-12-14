import { describe, expect, it } from "vitest";
import { assemble, planSave } from "./entity-store";
import { createSeedState } from "./seed";

const apply = (db: Map<string, unknown>, plan: ReturnType<typeof planSave>) => { plan.deletes.forEach((k) => db.delete(k)); plan.puts.forEach(([k, v]) => db.set(k, v)); };

describe("entity store plan", () => {
  it("first save writes everything, and the state round-trips in order", () => {
    const s = createSeedState();
    const db = new Map<string, unknown>();
    apply(db, planSave(null, s));
    expect(assemble((k) => db.get(k))).toEqual(s);
  });
  it("a later save writes only what changed", () => {
    const s = createSeedState();
    const next = { ...s, invoices: s.invoices.map((i, n) => (n === 0 ? { ...i, notes: "x" } : i)) };
    const plan = planSave(s, next);
    expect(plan.puts.map(([k]) => k).filter((k) => k !== "meta")).toEqual([`invoices:${s.invoices[0].id}`]);
    expect(plan.deletes).toEqual([]);
  });
  it("removed records are deleted and order is kept", () => {
    const s = createSeedState();
    const next = { ...s, invoices: s.invoices.slice(1) };
    const db = new Map<string, unknown>();
    apply(db, planSave(null, s));
    apply(db, planSave(s, next));
    expect(db.has(`invoices:${s.invoices[0].id}`)).toBe(false);
    expect((assemble((k) => db.get(k)) as { invoices: { id: string }[] }).invoices.map((i) => i.id)).toEqual(next.invoices.map((i) => i.id));
  });
  it("returns null when nothing is stored", () => expect(assemble(() => undefined)).toBeNull());
});
