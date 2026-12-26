import { beforeEach, describe, expect, it, vi } from "vitest";
import { createSeedState } from "../data/seed";
import { verifyEntries } from "../tamper-log";
import { appendRun, JOURNAL_KEY, loadJournal } from "./journal";
import { createRuntime, POLICY, type Agent, type Event } from "./runtime";
import { billsToRun, runAgents } from "./supervisor";
import { createTracer, metrics, toOtlp } from "./trace";

const quick = { ...POLICY, timeoutMs: 20, backoffMs: 0 };

function harness(agent: Agent<number, number>, faults: ("throw" | "hang" | "garbage" | null)[] = []) {
  const events: Event[] = [], tracer = createTracer(() => performance.now());
  const rt = createRuntime({ tracer, emit: (e) => events.push(e), policy: quick, fault: () => faults.shift() ?? null });
  return { events, tracer, call: () => rt.call(agent, 1, "bill", "root") };
}
const double: Agent<number, number> = { name: "Double", run: (n) => n * 2, check: (o, i) => o === i * 2 };

describe("runtime", () => {
  it("retries past a crash, a hang and a bad answer", async () => {
    for (const fault of ["throw", "hang", "garbage"] as const) {
      const h = harness(double, [fault]);
      expect(await h.call()).toEqual({ ok: true, value: 2, degraded: false });
      expect(h.events.map((e) => e.type)).toEqual(["attempt_failed"]);
    }
  });
  it("falls back and says the result is degraded", async () => {
    const h = harness({ ...double, run: () => { throw new Error("down"); }, fallback: (n) => n * 2 });
    expect(await h.call()).toEqual({ ok: true, value: 2, degraded: true });
  });
  it("opens the breaker, stops asking, then probes again", async () => {
    const run = vi.fn(() => { throw new Error("down"); });
    const h = harness({ ...double, run });
    await h.call(); await h.call(); // 3 attempts, then the 4th opens it
    expect(run).toHaveBeenCalledTimes(POLICY.breakerAfter);
    for (let i = 0; i < POLICY.breakerCooldown; i++) await h.call();
    expect(run).toHaveBeenCalledTimes(POLICY.breakerAfter);
    await h.call();
    expect(run).toHaveBeenCalledTimes(POLICY.breakerAfter + 1);
  });
});

describe("supervisor", () => {
  const state = createSeedState();
  it("decides every bill and drafts only where something was found", async () => {
    const report = await runAgents(state, { policy: quick });
    expect(report.results).toHaveLength(billsToRun(state).length);
    expect(report.results.some((r) => r.verdict === "draft_ready")).toBe(true);
    for (const r of report.results) expect(!!r.draft).toBe(r.verdict === "draft_ready");
    expect(metrics(report.spans).map((m) => m.agent)).toContain("Auditor");
    expect(toOtlp(report.spans, report.id, report.startedAt).resourceSpans[0].scopeSpans[0].spans).toHaveLength(report.spans.length);
  });
  it("never clears a bill under failure that a clean run would not clear", async () => {
    const clean = new Map((await runAgents(state, { policy: quick })).results.map((r) => [r.invoiceId, r.verdict]));
    for (const seed of [1, 2, 3, 4, 5]) {
      const report = await runAgents(state, { policy: quick, chaos: { seed, rate: 0.4 } });
      expect(report.events.some((e) => e.event.type === "attempt_failed")).toBe(true);
      for (const r of report.results) if (r.verdict === "clear") expect(clean.get(r.invoiceId)).toBe("clear");
    }
  }, 30_000);
  it("escalates a bill whose saved figures no longer match its seal", async () => {
    const [first] = billsToRun(state);
    const forged = { ...first, integrity: { version: 1 as const, payloadSha256: "0".repeat(64), ingestedAt: "2026-01-01T00:00:00.000Z" } };
    const report = await runAgents({ ...state, invoices: [forged] }, { policy: quick });
    expect(report.results[0].verdict).toBe("escalated");
  });
});

describe("journal", () => {
  beforeEach(() => {
    const map = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v), removeItem: (k: string) => void map.delete(k) });
  });
  const events = [{ event: { type: "a" }, at: "2026-01-01T00:00:00.000Z" }, { event: { type: "b" }, at: "2026-01-01T00:00:01.000Z" }];
  it("chains runs together and notices an edit", async () => {
    await appendRun(events); await appendRun(events);
    const log = loadJournal();
    if (log === "unreadable") throw new Error("unreadable");
    expect(log).toHaveLength(4);
    expect(await verifyEntries(log)).toBe(-1);
    log[1].event = { type: "forged" };
    localStorage.setItem(JOURNAL_KEY, JSON.stringify(log));
    expect(await verifyEntries(log)).toBe(1);
    expect((await appendRun(events)).saved).toBe(false); // the evidence is left as it is
  });
});
