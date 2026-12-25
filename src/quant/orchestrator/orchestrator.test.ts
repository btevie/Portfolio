import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoice, line } from "@/lib/audit/eval/fixtures";
import { canonical } from "@/lib/state-ledger";
import type { Invoice } from "@/lib/types";
import { ENGINES } from "./engines";
import { finiteEverywhere, runEngine } from "./guard";
import { inputHash } from "./key";
import { runQuantAudit, runQuantAuditYielding } from "./run";
import { need, ok, type Engine, type QuantAuditInput } from "./types";
import { QUANT_ENGINE_VERSION } from "./version";
import record from "./quant-version.json";

const day = (k: number) => new Date(Date.UTC(2025, 0, 1 + k)).toISOString().slice(0, 10);
const history = (n: number, price: (k: number) => string): Invoice[] => Array.from({ length: n }, (_, k) => invoice({
  id: `q${k}`, date: day(k * 30), createdAt: k + 1, number: `Q-${k}`, lines: [line("Plan", "1", price(k), { id: `p${k}` }), line("Service fee", "1", "2.50", { id: `f${k}`, kind: "fee" })],
}));
function input(n = 18, price = (k: number) => `${100 + (k % 4) * 3 + k}.00`): QuantAuditInput {
  const invoices = history(n, price), last = invoices[n - 1];
  return { invoiceId: last.id, invoices, recovery: [], vendors: [{ id: last.vendorId, name: last.vendorName } as QuantAuditInput["vendors"][number]], medicalBills: {}, open: [], today: day(n * 30), dupDays: 5 };
}
const engine = (run: Engine["run"], infinite?: string[]): Engine => ({ id: "t", level: "1", title: "t", run, infinite });
const only = (e: Engine) => { const i = input(2); return runEngine(e, i, i.invoices[1]); };

describe("pipeline", { timeout: 60_000 }, () => {
  it("runs every engine with no faults, and the same input gives the same answer", () => {
    const a = runQuantAudit(input()), b = runQuantAudit(input());
    expect(a.items.map((i) => i.id)).toEqual(ENGINES.map((e) => e.id));
    expect(new Set(ENGINES.map((e) => e.id)).size).toBe(ENGINES.length);
    expect(a.items.filter((i) => i.status === "error")).toEqual([]);
    expect(a).toEqual(b);
    expect(a.engineVersion).toBe(QUANT_ENGINE_VERSION);
  });
  it.each([["one bill", input(1)], ["identical bills", input(24, () => "100.00")], ["zero bills", input(20, () => "0.00")], ["huge bills", input(20, (k) => `${9_000_000_000 + k}.00`)]])("%s: no faults and only finite figures", (_, i) => {
    const out = runQuantAudit(i);
    expect(out.items.filter((x) => x.status === "error")).toEqual([]);
    expect(finiteEverywhere(out)).toBe(true);
    expect(() => canonical(out)).not.toThrow();
  });
  it("turns non-finite figures and throws into statuses", () => {
    expect(only(engine(() => ok({ x: [1, NaN] }, "v"))).status).toBe("degenerate_variance");
    expect(only(engine(() => ok({ death: Infinity }, "v"))).status).toBe("degenerate_variance");
    expect(only(engine(() => ok({ death: Infinity }, "v"), ["death"])).status).toBe("ok");
    expect(only(engine(() => need("n"))).status).toBe("insufficient_data");
    expect(only(engine(() => { throw new Error("boom"); }))).toMatchObject({ status: "error" });
  });
  it("shows no win percentage on a claim with too few closed cases", () => {
    const i = input();
    i.recovery = [{ id: "r1", invoiceId: i.invoiceId, vendorId: i.invoices[0].vendorId, vendorName: "V", currency: i.invoices[0].currency, amount: "10.00", status: "flagged", title: "t", notes: "", createdAt: day(500), events: [] } as unknown as QuantAuditInput["recovery"][number]];
    const item = runQuantAudit(i).items.find((x) => x.id === "dispute-value")!;
    expect(item.status).toBe("ok");
    expect(JSON.stringify(item)).not.toMatch(/winMean|winLo|winHi/);
  });
  it("gives the main-thread fallback exactly the worker's answer", async () => {
    const i = input();
    expect(await runQuantAuditYielding(i)).toEqual(runQuantAudit(structuredClone(i)));
  });
  it("hashes everything an engine reads", () => {
    const i = input(), h = inputHash(i);
    expect(inputHash(structuredClone(i))).toBe(h);
    const changed: Partial<QuantAuditInput>[] = [{ today: day(1) }, { dupDays: 6 }, { debitDate: day(1) }, { approvalLimit: 5 }, { invoiceId: "q0" }, { invoices: i.invoices.slice(1) },
      { invoices: i.invoices.map((b, k) => (k ? b : { ...b, total: "1.00" })) }, { vendors: [{ ...i.vendors[0], name: "Other" }] }];
    for (const c of changed) expect(inputHash({ ...i, ...c }), Object.keys(c)[0]).not.toBe(h);
  });
});

/**
 * quant-version.json holds a fingerprint of the answers over fixed histories. When an engine's output changes this fails until the
 * version is bumped, which is what makes stored results stale. Refresh with UPDATE_QUANT_FINGERPRINT=1.
 */
describe("engine version", () => {
  // Recorded on Apple silicon. The last decimals of some engines differ on other processors, so the comparison only means something here.
  it.skipIf(process.arch !== "arm64")("is bumped whenever the answers change", () => {
    const round = (_: string, v: unknown) => (typeof v === "number" && !Number.isInteger(v) ? Number(v.toPrecision(9)) : v);
    const answers = [input(), input(6), input(40, (k) => `${80 + ((k * 37) % 23)}.${10 + (k % 80)}`)].map((i) => runQuantAudit(i).items);
    const fingerprint = createHash("sha256").update(JSON.stringify(answers, round)).digest("hex");
    if (process.env.UPDATE_QUANT_FINGERPRINT) writeFileSync(path.join(import.meta.dirname, "quant-version.json"), `${JSON.stringify({ version: record.version, fingerprint })}\n`);
    else expect(fingerprint, "The quant answers changed. Bump `version` in quant-version.json, then run with UPDATE_QUANT_FINGERPRINT=1.").toBe(JSON.parse(readFileSync(path.join(import.meta.dirname, "quant-version.json"), "utf8")).fingerprint);
  }, 60_000);
});

// ---- cache, worker and cancellation -----------------------------------------------------------------------------------------

function storage() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), key: (n: number) => [...m.keys()][n] ?? null, get length() { return m.size; } };
}
type Msg = { id: number; input: QuantAuditInput; hash: string };
/** Stands in for the browser worker: same code, plain-data copy, answer on a later tick. */
class FakeWorker {
  static made: FakeWorker[] = [];
  static mode: "answer" | "hang" | "crash" = "answer";
  dead = false;
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onerror: (() => void) | null = null;
  constructor() { FakeWorker.made.push(this); }
  postMessage(m: Msg) {
    const { id, input: i, hash } = structuredClone(m);
    if (FakeWorker.mode === "hang") return;
    setTimeout(() => {
      if (this.dead) return;
      if (FakeWorker.mode === "crash") this.onerror?.();
      else this.onmessage?.({ data: structuredClone({ id, ok: true, value: runQuantAudit(i, undefined, hash) }) });
    }, 0);
  }
  terminate() { this.dead = true; }
}

describe("cache and worker", { timeout: 60_000 }, () => {
  let store: ReturnType<typeof storage>;
  const load = async () => ({ ...(await import("./client")), ...(await import("./cache")) });
  beforeEach(() => {
    vi.resetModules();
    store = storage();
    vi.stubGlobal("window", { localStorage: store, addEventListener: () => {} });
    vi.stubGlobal("localStorage", store);
    vi.stubGlobal("Worker", FakeWorker);
    FakeWorker.made = []; FakeWorker.mode = "answer";
  });
  afterEach(() => vi.unstubAllGlobals());

  it("answers a repeat view from the cache, also after a reload", async () => {
    const first = await load(), a = await first.auditBill(input());
    expect(first.auditStats.worker).toBe(1);
    expect(await first.auditBill(input())).toEqual(a);
    expect(first.auditStats.cache).toBe(1);
    await vi.waitFor(() => expect(store.getItem(first.CACHE_KEY)).toContain(a.inputHash));
    vi.resetModules();
    const again = await load();
    expect(await again.auditBill(input())).toEqual(a);
    expect(again.auditStats).toMatchObject({ cache: 1, worker: 0, fallback: 0 });
  });
  it("leaves results from another engine version unused and drops them", async () => {
    const first = await load(), a = await first.auditBill(input());
    await vi.waitFor(() => expect(store.getItem(first.CACHE_KEY)).not.toBeNull());
    store.setItem(first.CACHE_KEY, store.getItem(first.CACHE_KEY)!.replaceAll(QUANT_ENGINE_VERSION, "older"));
    vi.resetModules();
    const again = await load();
    expect(await again.auditBill(input())).toEqual(a);
    expect(again.auditStats).toMatchObject({ cache: 0, worker: 1 });
    await vi.waitFor(() => expect(store.getItem(again.CACHE_KEY)).not.toContain("older"));
  });
  it("misses when the bill's history changes, and keeps at most CACHE_MAX results", async () => {
    const c = await load();
    for (let n = 1; n <= c.CACHE_MAX + 2; n++) await c.auditBill(input(2, (k) => `${n + k}.00`));
    expect(c.auditStats).toMatchObject({ cache: 0, worker: c.CACHE_MAX + 2 });
    await vi.waitFor(() => expect((JSON.parse(store.getItem(c.CACHE_KEY)!) as unknown[]).length).toBeLessThanOrEqual(c.CACHE_MAX));
  });
  it("rebuilds from a damaged cache", async () => {
    store.setItem("overbill:quant-cache", "{not json");
    const c = await load();
    expect((await c.auditBill(input())).items).toHaveLength(ENGINES.length);
  });
  it("writes nothing readable while the lock is on", async () => {
    store.setItem("overbill:vault", "sealed");
    const session = await import("@/lib/data/vault-session");
    vi.spyOn(session, "vaultEnabled").mockReturnValue(true);
    store.setItem("overbill:quant-cache", "left over from before the lock");
    const c = await load();
    await c.auditBill(input());
    expect(store.getItem(c.CACHE_KEY)).toBeNull();
  });
  it.each(["missing", "crash"] as const)("falls back with the same answer when the worker is %s", async (how) => {
    if (how === "missing") vi.stubGlobal("Worker", undefined); else FakeWorker.mode = "crash";
    const c = await load();
    expect(await c.auditBill(input())).toEqual(runQuantAudit(input()));
    expect(c.auditStats).toMatchObject({ worker: 0, fallback: 1 });
  });
  it("cancels a running job by ending its worker, and serves the next bill", async () => {
    FakeWorker.mode = "hang";
    const c = await load(), stop = new AbortController();
    const slow = c.auditBill(input(), stop.signal), rejected = expect(slow).rejects.toMatchObject({ name: "AbortError" });
    await vi.waitFor(() => expect(FakeWorker.made).toHaveLength(1));
    stop.abort();
    await rejected;
    expect(FakeWorker.made[0].dead).toBe(true);
    FakeWorker.mode = "answer";
    expect((await c.auditBill(input(5))).invoiceId).toBe("q4");
    expect(c.auditStats).toMatchObject({ cancelled: 1, fallback: 0, worker: 1 });
  });
  it("stops the fallback between engines and stores nothing", async () => {
    vi.stubGlobal("Worker", undefined);
    const c = await load(), stop = new AbortController();
    const running = c.auditBill(input(), stop.signal), rejected = expect(running).rejects.toMatchObject({ name: "AbortError" });
    setTimeout(() => stop.abort(), 0);
    await rejected;
    expect(c.auditStats).toMatchObject({ fallback: 0, cancelled: 1 });
    expect(store.getItem(c.CACHE_KEY)).toBeNull();
  });
});
