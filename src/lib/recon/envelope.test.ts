import { describe, expect, it } from "vitest";
import { probabilityMargin, selectUncertain, type Scored } from "../fixtures/uncertainty";
import { deepFreeze } from "../freeze";
import type { Invoice } from "../types";
import { residualOf } from "../audit/verified";
import { coMovementFindings } from "./co-movement";
import { billConstraints, conservationFindings, feasible, minimalConflicts, type Constraint } from "./conservation";
import { RECON_VERSION, replayRecon, sealRecon } from "./envelope";
import { regimeFindings, regimes, SHIFT_PROB } from "./regimes";

const month = (n: number) => `2026-${String(n).padStart(2, "0")}-01`;
const bill = (id: string, date: string, total = "100.00", over: Partial<Invoice> = {}): Invoice => ({
  id, vendorId: "v1", vendorName: "Northwind", number: `INV-${id}`, date, dueDate: date, currency: "EUR",
  lineItems: [{ id: "l1", description: "Hosting", quantity: "1", unitPrice: total, total, kind: "item" }],
  subtotal: total, discounts: "0.00", fees: "0.00", taxAmount: "0.00", total, paymentStatus: "paid", source: "upload", createdAt: 1, ...over,
});
const line = (id: string, total: string, qty = "1", unit = total) => ({ id, description: id, quantity: qty, unitPrice: unit, total, kind: "item" as const });
const two = (over: Partial<Invoice> = {}) => bill("a", month(1), "121.00", { lineItems: [line("a", "40.00"), line("b", "60.00")], subtotal: "100.00", taxAmount: "21.00", ...over });
const series = (amounts: number[], vendorId = "v1") => amounts.map((a, i) => bill(`${vendorId}-${i}`, month(i + 1), a.toFixed(2), { vendorId, createdAt: i }));

const isMinimal = (core: Constraint[]) => !feasible(core) && core.every((c) => feasible(core.filter((x) => x !== c)));

describe("conservation solver", () => {
  it("is silent when the figures fit, including a cent of rounding", () => {
    expect(conservationFindings([two()])).toEqual([]);
    expect(conservationFindings([two({ total: "121.01" })])).toEqual([]);
    expect(conservationFindings([two({ lineItems: [line("a", "40.00", "3", "13.3333"), line("b", "60.00")] })])).toEqual([]);
  });
  it.each([
    ["a wrong total", { total: "131.00" }, ["foot", "sub", "total"]],
    ["a wrong subtotal", { subtotal: "110.00" }, ["sum", "sub", "t0"]],
    ["a line that does not multiply out", { lineItems: [line("a", "40.00", "2", "25.00"), line("b", "60.00")] }, ["t0", "q0"]],
  ])("names a minimal clash for %s", (_n, over, includes) => {
    const cores = minimalConflicts(billConstraints(two(over))!);
    expect(cores.length).toBeGreaterThan(0);
    for (const core of cores) expect(isMinimal(core)).toBe(true);
    expect(cores.some((core) => includes.every((id) => core.some((c) => c.id === id)))).toBe(true);
  });
  it("keeps a line clash down to the two figures on that line", () => {
    const cores = minimalConflicts(billConstraints(two({ lineItems: [line("a", "40.00", "2", "25.00"), line("b", "60.00")] }))!);
    expect(cores.map((c) => c.map((x) => x.id).sort())).toContainEqual(["q0", "t0"]);
  });
  it("stays quick on a long bill that does not add up", () => {
    const lines = Array.from({ length: 300 }, (_, i) => line(`n${i}`, "1.00"));
    const t = performance.now();
    expect(conservationFindings([bill("long", month(1), "999.00", { lineItems: lines, subtotal: "300.00" })])).toHaveLength(1);
    expect(performance.now() - t).toBeLessThan(20_000);
  });
  it("does not ask again about figures you confirmed, until one changes", () => {
    const b = two({ total: "131.00" });
    const confirmed = { ...b, figuresConfirmed: residualOf(b)!.stamp };
    expect(conservationFindings([confirmed])).toEqual([]);
    expect(conservationFindings([{ ...confirmed, total: "132.00" }])).toHaveLength(1);
  });
  it("takes no claim from a line without a quantity or price", () =>
    expect(conservationFindings([two({ lineItems: [line("a", "40.00", "", ""), line("b", "60.00")] })])).toEqual([]));
  it("reports without money and without touching the bill", () => {
    const [f] = conservationFindings(deepFreeze([two({ total: "999.00" })]));
    expect(f).toMatchObject({ kind: "figures_conflict", amount: "0.00", title: expect.stringMatching(/^Needs review/) });
  });
});

describe("level changes and one-offs", () => {
  const flat = [100, 100, 101, 100, 100, 100];
  it("sees no change in a steady series", () => expect(regimes([...flat, 100, 101])).toMatchObject({ start: 0, spikes: [] }));
  it("dates a lasting step", () => {
    const r = regimes([...flat, 125, 125, 126])!;
    expect(r.start).toBe(6);
    expect(r.probability).toBeGreaterThanOrEqual(SHIFT_PROB);
    expect(r.step).toBeCloseTo(0.25, 2);
  });
  it("treats a single jump that comes back as a spike, not a new level", () => {
    expect(regimes([...flat, 180, 100, 100])).toMatchObject({ start: 0, spikes: [6] });
    expect(regimeFindings(series([...flat, 180, 100])).map((f) => f.kind)).toEqual(["one_off_spike"]);
  });
  it("does not call one new bill a lasting change", () => expect(regimeFindings(series([...flat, 130]))).toEqual([]));
  it("lets an old change become the price", () => {
    const amounts = [...flat, ...Array<number>(14).fill(130)];
    expect(regimeFindings(amounts.map((a, i) => bill(`o${i}`, `${2025 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}-01`, a.toFixed(2), { createdAt: i })))).toEqual([]);
  });
  it("skips usage-billed vendors", () => expect(regimeFindings(series([...flat, 125, 125]), [{ id: "v1", name: "N", category: "Software", billing: "variable", monitoring: { enabled: true, notify: false } }])).toEqual([]));

  /** The cases nearest the line are the ones pinned: a change to the model shows up here first. */
  it("keeps the verdicts on the least certain series", () => {
    const cases: Scored<number>[] = [3, 4, 5, 6, 8, 10, 15, 25].flatMap((pct) => [1, 2, 3].map((n) => {
      const r = regimes([...flat, ...Array<number>(n).fill(100 + pct)])!;
      const shifted = r.start > 0 && r.probability >= SHIFT_PROB;
      return { id: `${pct}x${n}`, verdict: shifted ? "shift" : "same", margin: probabilityMargin(r.start ? r.probability : 0, SHIFT_PROB), item: pct };
    }));
    const picked = selectUncertain(cases, 6);
    expect(new Set(picked.map((c) => c.verdict))).toEqual(new Set(["shift", "same"]));
    expect(picked.map((c) => `${c.id}:${c.verdict}`)).toMatchSnapshot();
  });
});

describe("uncertainty selection", () => {
  const c = (id: string, verdict: string, margin: number) => ({ id, verdict, margin, item: null });
  it("takes the closest cases, alternating verdicts", () =>
    expect(selectUncertain([c("a", "x", 0.1), c("b", "x", 0.2), c("c", "y", 0.9), c("d", "x", 0.05)], 3).map((s) => s.id)).toEqual(["d", "c", "a"]));
  it("never returns more than it was given", () => expect(selectUncertain([c("a", "x", 0)], 5)).toHaveLength(1));
});

describe("cross-vendor windows", () => {
  const vendor = (v: string, lastDate: string) => [month(1), month(2), month(3), month(4), lastDate].map((d, i) => bill(`${v}-${i}`, d, "100.00", { vendorId: v, vendorName: v }));
  it("flags three vendors shortening together", () => {
    const [f] = coMovementFindings(["a", "b", "c"].flatMap((v, i) => vendor(v, `2026-04-1${i}`)));
    expect(f).toMatchObject({ kind: "window_comovement", amount: "0.00" });
    expect(f.evidence).toHaveLength(3);
  });
  it("stays silent for two, or for ordinary month lengths", () => {
    expect(coMovementFindings(["a", "b"].flatMap((v) => vendor(v, "2026-04-10")))).toEqual([]);
    expect(coMovementFindings(["a", "b", "c"].flatMap((v) => vendor(v, month(5))))).toEqual([]);
  });
});

describe("replay", () => {
  const input = () => ({ state: { invoices: [...series([100, 100, 101, 100, 100, 100, 125, 125]), two({ id: "bad", vendorId: "v2", total: "131.00" })], recovery: [] }, quotes: [], statements: [], holds: [], today: "2026-12-20" });
  it("reproduces itself, also after a round trip through text", async () => {
    const e = await sealRecon(input());
    expect(await replayRecon(JSON.parse(JSON.stringify(e)))).toEqual({ status: "reproduced" });
    expect((await sealRecon(input())).sha256).toBe(e.sha256);
  });
  it("keeps the insurer figures the statement checks read", async () => {
    const medicalBills = { m: { patientResponsibility: "20.00" } };
    const e = await sealRecon({ ...input(), state: { invoices: [bill("m", month(1), "90.00", { paymentStatus: "unpaid" })], recovery: [], medicalBills } as never,
      statements: [{ id: "s", vendorId: "v1", label: "Nov", currency: "EUR", lines: [{ id: "1", date: month(2), ref: "INV-m", description: "Visit", amount: "90.00", kind: "charge" }] }] });
    expect(e.outcomes.map((o) => o.kind)).toContain("insurer_delta");
    expect(await replayRecon(e)).toEqual({ status: "reproduced" });
  });
  it("refuses an edited envelope or other rules, and names a divergence", async () => {
    const e = await sealRecon(input());
    expect((await replayRecon({ ...e, inputs: { ...e.inputs, today: "2027-01-01" } })).status).toBe("tampered");
    const reseal = async (body: Omit<typeof e, "sha256">) => ({ ...body, sha256: await (await import("../export-pack")).sha256Hex((await import("../canonical-json")).canonicalize(body)) });
    const { sha256: _old, ...body } = e; void _old;
    expect(await replayRecon(await reseal({ ...body, versions: { ...body.versions, recon: "0" } }))).toEqual({ status: "version_mismatch", differs: ["recon"] });
    expect((await replayRecon(await reseal({ ...body, outcomes: body.outcomes.slice(1) }))).status).toBe("diverged");
  });
  /** If this fails because a rule now answers differently, raise RECON_VERSION and update the snapshot with it. */
  it("answers the same as when this version was pinned", async () => {
    const e = await sealRecon(input());
    expect({ version: RECON_VERSION, outcomes: e.outcomes.map((o) => `${o.id} ${o.severity} ${o.amount}`) }).toMatchSnapshot();
  });
});
