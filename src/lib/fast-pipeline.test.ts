import { describe, expect, it, beforeEach } from "vitest";
import { createSeedState } from "./data/seed";
import { auditAllUncached } from "./data/selectors";
import { baselinePolicy } from "./credits";
import { auditInvoice, configFromSettings } from "./audit/engine";
import { auditCacheStats, auditCached, clearAuditCache, fastAudit, twoStageAudit } from "./audit/fast-path";
import { auditOffThread, offThreadStats } from "./audit/audit-offthread";
import { crossFoot, applyRepair, nextUncertain, decimalShifts } from "./extraction/cross-foot";
import { inferDocLocale, parseDocAmount } from "./extraction/doc-locale";
import { KEYS, startTriage, streakLine, summarize, triageReduce, isDone, current } from "./rapid-triage";
import { streakNotes } from "./sound";
import type { AuditContext } from "./audit/types";
import type { Invoice } from "./types";

const state = createSeedState();
const ctxFor = (): AuditContext => ({ today: "2026-12-06", invoices: state.invoices.filter((i) => !i.isCredit), contractRates: state.contractRates, config: configFromSettings(state.settings), baseline: baselinePolicy(state) });
const target = (): Invoice => state.invoices.find((i) => !i.isCredit)!;

describe("two-stage audit", () => {
  beforeEach(() => clearAuditCache());

  it("fast verdict is under 30ms on every seed bill, and its findings are all in the deep result", () => {
    const ctx = ctxFor();
    for (const inv of state.invoices) fastAudit(inv, ctx); // warm-up: the first pass pays for JIT, not for the rules
    const times: number[] = [];
    for (const inv of state.invoices) {
      const fast = fastAudit(inv, ctx);
      times.push(fast.ms);
      const deep = auditInvoice(inv, ctx);
      const deepIds = new Set(deep.findings.map((f) => f.id));
      for (const f of fast.findings) expect(deepIds.has(f.id), `${inv.id}: ${f.id}`).toBe(true);
    }
    times.sort((a, b) => a - b);
    const p95 = times[Math.floor(times.length * 0.95)];
    console.log(`[bench] fast stage over ${times.length} bills: p95 ${p95.toFixed(2)} ms, worst ${times[times.length - 1].toFixed(2)} ms`);
    expect(p95).toBeLessThan(30); // p95 so a scheduler hiccup under parallel test load cannot fail the build
  });

  it("returns the cached result in under 2ms and the same findings as a fresh audit", () => {
    const ctx = ctxFor(), inv = target();
    const first = auditCached(inv, ctx);
    const t0 = performance.now(); const again = auditCached(inv, ctx); const ms = performance.now() - t0;
    console.log(`[bench] cached audit: ${ms.toFixed(3)} ms`);
    expect(ms).toBeLessThan(2);
    expect(again).toBe(first);
    expect(auditCacheStats.hits).toBe(1);
    expect(first).toEqual(auditInvoice(inv, ctx));
  });

  it("misses when the bill, its history, the day or the settings change", () => {
    const ctx = ctxFor(), inv = target();
    auditCached(inv, ctx);
    const edited = { ...inv, total: "999999.00" };
    expect(auditCached(edited, ctx)).not.toBe(auditCached(inv, ctx));
    const missesBefore = auditCacheStats.misses;
    auditCached(inv, { ...ctx, today: "2026-12-07" });
    auditCached(inv, { ...ctx, invoices: ctx.invoices.slice(1) });
    auditCached({ ...inv, vendorId: "other" }, ctx); // fields the content fingerprint ignores must still miss
    auditCached({ ...inv, extraction: "mock" } as Invoice, ctx);
    auditCached(inv, { ...ctx, config: { ...ctx.config, roundingTolerance: "0.50" } });
    expect(auditCacheStats.misses).toBe(missesBefore + 5);
  });

  it("whole-state audit is identical cold and from cache", () => {
    const cold = auditAllUncached(state, baselinePolicy(state), "2026-12-06");
    const hitsBefore = auditCacheStats.hits;
    const warm = auditAllUncached(state, baselinePolicy(state), "2026-12-06");
    expect(auditCacheStats.hits - hitsBefore).toBe(state.invoices.length);
    expect(warm).toEqual(cold);
    clearAuditCache();
    expect(auditAllUncached(state, baselinePolicy(state), "2026-12-06")).toEqual(cold);
  });

  it("deep stage resolves off thread, falling back to the main thread under Node", async () => {
    const ctx = ctxFor(), inv = target();
    const { fast, deep } = twoStageAudit(inv, ctx, auditOffThread);
    expect(fast.stage).toBe("fast");
    const full = await deep;
    expect(full.invoiceId).toBe(inv.id);
    expect(offThreadStats.fallback).toBeGreaterThan(0);
    expect(full.classification).toBe(auditInvoice(inv, ctx).classification);
  });
});

describe("locale-aware amounts", () => {
  it.each([
    ["1.234,56", "Totaal €1.234,56 incl. btw", "1234.56"],
    ["1,234.56", "Total $1,234.56", "1234.56"],
    ["1'234.56", "Total CHF 1'234.56", "1234.56"],
    ["1'234,56", "Total 1'234,56", "1234.56"],
    ["12,50", "Item 12,50 Total 99,00", "12.50"],
  ])("%s -> %s", (raw, doc, out) => expect(parseDocAmount(raw, doc).value).toBe(out));

  it("settles a lone 1.250 from the neighbouring figures", () => {
    expect(parseDocAmount("1.250", "Pakket 1.250 Verzending 4,95 Totaal 1.254,95").value).toBe("1250");
    expect(parseDocAmount("1.250", "Pack 1.250 Shipping 4.95 Total 1,254.95").value).toBe("1.250");
  });
  it("flags a lone three-digit group as ambiguous when nothing settles it", () => {
    expect(parseDocAmount("1.250", "Total 1.250").ambiguous).toBe(true);
    expect(parseDocAmount("1.250", "Total 4,95 en 1.250").ambiguous).toBe(false);
  });
  it("votes from separators", () => {
    expect(inferDocLocale("12,34 56,78").locale).toBe("eu");
    expect(inferDocLocale("12.34 56.78 1,000.00").locale).toBe("us");
    expect(inferDocLocale("CHF 1'234.50").swiss).toBe(true);
  });
});

const line = (description: string, quantity: string, unitPrice: string, total: string) => ({ description, quantity, unitPrice, total, kind: "item" });

describe("cross-foot solver", () => {
  it("verifies lines and the subtotal that add up", () => {
    const r = crossFoot({ lines: [line("Hosting", "2", "12.50", "25.00"), line("Backup", "1", "9.99", "9.99")], subtotal: "34.99" });
    expect(r.balanced).toBe(true);
    expect(Object.values(r.tags).every((t) => t === "verified")).toBe(true);
  });
  it("offers a one-click repair for a lost decimal and applies it", () => {
    const lines = [line("Hosting", "2", "12.50", "2500"), line("Backup", "1", "9.99", "9.99")];
    const r = crossFoot({ lines, subtotal: "34.99" });
    expect(r.diagnoses[0].kind).toBe("ocr_glitch");
    expect(r.diagnoses[0].repair).toMatchObject({ line: 0, field: "total", from: "2500", to: "25.00", why: "decimal" });
    expect(r.tags["l0.total"]).toBe("check-decimal");
    const fixed = applyRepair({ lines, subtotal: "34.99" } as never, r.diagnoses[0].repair!);
    expect(crossFoot({ lines: fixed.lines, subtotal: fixed.subtotal }).balanced).toBe(true);
  });
  it("offers a repair for a swapped character (8 for 3)", () => {
    const r = crossFoot({ lines: [line("Licence", "3", "10.00", "80.00")], subtotal: "30.00" });
    expect(r.diagnoses[0].repair).toMatchObject({ field: "total", to: "30.00", why: "digit" });
  });
  it("calls a gap the vendor's when the subtotal agrees with the printed line total", () => {
    const r = crossFoot({ lines: [line("Support", "2", "45.00", "120.00"), line("Setup", "1", "10.00", "10.00")], subtotal: "130.00" });
    expect(r.diagnoses[0]).toMatchObject({ kind: "vendor_overcharge", line: 0, expected: "90.00", delta: "30.00" });
    expect(r.diagnoses[0].repair).toBeUndefined();
    expect(r.tags["l0.total"]).toBe("vendor-overcharge");
  });
  it("reports an undercharge as such, and offers no repair when two slips would fit", () => {
    expect(crossFoot({ lines: [line("A", "2", "50.00", "90.00")] }).diagnoses[0].kind).toBe("vendor_undercharge");
    const amb = crossFoot({ lines: [line("A", "5", "5.00", "30.00")] });
    expect(amb.diagnoses[0].repair).toBeUndefined();
  });
  it("handles per-line discount and tax exactly", () => {
    const ok = crossFoot({ lines: [{ ...line("A", "3", "10.00", "27.10"), discount: "5.00", tax: "2.10" }] });
    expect(ok.balanced).toBe(true);
  });
  it("catches a subtotal that does not match the lines", () => {
    const r = crossFoot({ lines: [line("A", "1", "10.00", "10.00"), line("B", "1", "20.00", "20.00")], subtotal: "300.00" });
    expect(r.diagnoses.some((d) => d.line === null)).toBe(true);
  });
  it("tags a wrapped description and merges it", () => {
    const lines = [line("Premium support plan, annual", "", "", ""), line("", "1", "99.00", "99.00")];
    const r = crossFoot({ lines });
    expect(r.tags["l1.total"]).toBe("wrapped-line");
    const merged = applyRepair({ lines } as never, r.diagnoses[0].repair!);
    expect(merged.lines).toHaveLength(1);
    expect(merged.lines[0].description).toBe("Premium support plan, annual");
  });
  it("reads negative discount lines instead of flagging them", () => {
    const r = crossFoot({ lines: [line("Plan", "1", "100.00", "100.00"), line("Loyalty discount", "1", "-10.00", "-10.00")], subtotal: "90.00" });
    expect(r.balanced).toBe(true);
  });
  it("decimal shifts keep the digits", () => expect(decimalShifts("12.70")).toEqual(expect.arrayContaining(["0.127", "1.27", "127", "1270"])));
  it("Tab/Enter navigation visits only uncertain fields", () => {
    const order = ["a", "b", "c", "d"], unc = new Set(["b", "d"]);
    expect(nextUncertain(order, unc, "a")).toBe("b");
    expect(nextUncertain(order, unc, "b")).toBe("d");
    expect(nextUncertain(order, unc, "d")).toBeNull();
    expect(nextUncertain(order, unc, "d", 1, true)).toBe("b");
    expect(nextUncertain(order, unc, "d", -1)).toBe("b");
  });
});

describe("rapid triage", () => {
  const items = [{ id: "f1", amount: "20.50", currency: "EUR" as const }, { id: "f2", amount: "0.00", currency: "EUR" as const }, { id: "f3", amount: "10.25", currency: "EUR" as const }];
  it("maps the keys", () => expect(KEYS).toEqual({ a: "approve", d: "dispute", s: "snooze", z: "undo" }));
  it("tracks streak, cleared count and exact protected money", () => {
    let s = startTriage(items);
    s = triageReduce(s, { type: "dispute" });
    s = triageReduce(s, { type: "approve" });
    s = triageReduce(s, { type: "dispute" });
    const sum = summarize(s);
    expect(sum).toMatchObject({ cleared: 3, streak: 3, snoozed: 0, protectedBy: { EUR: "30.75" }, inboxZero: true });
    expect(streakLine(sum)).toBe("3 bills cleared · €30.75 protected");
    expect(isDone(s)).toBe(true);
  });
  it("ignores a dispute with nothing at stake", () => {
    const s = triageReduce(triageReduce(startTriage(items), { type: "approve" }), { type: "dispute" });
    expect(s.log).toHaveLength(1);
    expect(current(s)?.id).toBe("f2");
  });
  it("snooze breaks the streak and blocks Inbox Zero; undo restores both", () => {
    let s = startTriage(items);
    s = triageReduce(s, { type: "approve" }); s = triageReduce(s, { type: "snooze" }); s = triageReduce(s, { type: "approve" });
    let sum = summarize(s);
    expect(sum).toMatchObject({ cleared: 2, streak: 1, best: 1, snoozed: 1, inboxZero: false });
    s = triageReduce(s, { type: "undo" }); s = triageReduce(s, { type: "undo" });
    sum = summarize(s);
    expect(sum).toMatchObject({ cleared: 1, streak: 1, snoozed: 0 });
    expect(current(s)?.id).toBe("f2");
  });
  it("undo on an empty session and any key after the end are no-ops", () => {
    const s0 = startTriage(items);
    expect(triageReduce(s0, { type: "undo" })).toBe(s0);
    let s = s0;
    for (let n = 0; n < 3; n++) s = triageReduce(s, { type: "approve" });
    expect(triageReduce(s, { type: "approve" })).toBe(s);
  });
  it("keeps currencies apart", () => {
    let s = startTriage([{ id: "a", amount: "5.00", currency: "EUR" }, { id: "b", amount: "7.00", currency: "USD" }]);
    s = triageReduce(triageReduce(s, { type: "dispute" }), { type: "dispute" });
    expect(summarize(s).protectedBy).toEqual({ EUR: "5.00", USD: "7.00" });
  });
  it("an empty session still names the bill currency", () => expect(streakLine(summarize(startTriage(items)), "USD")).toBe("0 bills cleared · US$0.00 protected"));
  it("the streak cue climbs in pitch with a quiet harmonic above", () => {
    const [a, b] = [streakNotes(1), streakNotes(4)];
    expect(b[0].freq).toBeGreaterThan(a[0].freq);
    expect(a[1].freq).toBeCloseTo(a[0].freq * 2);
    expect(a[0].gain).toBeLessThan(0.1);
  });
});

describe("two-stage whole-state audit", () => {
  it("instant verdicts are a subset of the full audit; priming makes the full one instant", async () => {
    const { auditAllFast, auditAll, peekAudit, primeAudit } = await import("./data/selectors");
    const { synth } = await import("./data/testref/synth");
    const { auditStateOffThread } = await import("./audit/audit-offthread");
    const big = { ...createSeedState(), invoices: synth(200, 20) };
    const t0 = performance.now(); const fast = auditAllFast(big); const fastMs = performance.now() - t0;
    console.log(`[bench] instant verdicts for 200 bills: ${fastMs.toFixed(1)} ms`);
    const full = auditAll(big);
    for (const id of Object.keys(full)) { const ids = new Set(full[id].findings.map((f) => f.id)); for (const f of fast[id].findings) expect(ids.has(f.id)).toBe(true); }
    const fresh = { ...big, invoices: [...big.invoices] }; // same data, new objects: nothing is known about it yet
    expect(peekAudit(fresh)).toBeNull();
    const viaWorkerPath = await auditStateOffThread(fresh); // Node: runs on the main thread
    expect(viaWorkerPath).toEqual(full);
    primeAudit(fresh, viaWorkerPath);
    expect(peekAudit(fresh)).toBe(viaWorkerPath);
  });
});
