/**
 * Plans each bill and hands it to the specialists, picking who is needed from what the earlier ones found.
 * The one rule that no failure may break: a bill is "clear" only when every check it needed ran in full.
 */
import { auditor, drafter, intake, paymentGuard, reviewer, verifier, type BillJob } from "./bill-agents";
import { createRuntime, POLICY, type Event, type Fault, type Policy } from "./runtime";
import { createTracer, type Span } from "./trace";
import type { AppState, Invoice } from "../types";

export type Verdict = "clear" | "draft_ready" | "needs_you" | "escalated";
export interface BillResult { invoiceId: string; verdict: Verdict; reasons: string[]; draft?: string; degraded: boolean }
export type JournalEvent = Event
  | { type: "run_started"; run: string; bills: number; chaos: boolean }
  | { type: "decided"; bill: string; verdict: Verdict; degraded: boolean; findings: string[] }
  | { type: "run_finished"; run: string; counts: Record<Verdict, number> };
export interface RunReport { id: string; startedAt: string; chaos: boolean; results: BillResult[]; spans: Span[]; events: { event: JournalEvent; at: string }[] }

export interface RunOptions {
  chaos?: { seed: number; rate: number };
  policy?: Policy;
  now?: () => number;
  clock?: () => string;
  onProgress?: (done: number, total: number) => void;
}

export const billsToRun = (state: AppState): Invoice[] => state.invoices.filter((i) => !i.isCredit && !i.voided);

/** A small seeded generator (mulberry32), so a chaos run that finds a bug can be replayed exactly. */
export function chaosFaults(seed: number, rate: number): () => Fault | null {
  let a = seed >>> 0;
  const rand = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return () => (rand() < rate ? (["throw", "garbage", "throw", "hang"] as const)[Math.floor(rand() * 4)] : null);
}

export async function runAgents(state: AppState, options: RunOptions = {}): Promise<RunReport> {
  const clock = options.clock ?? (() => new Date().toISOString());
  const tracer = createTracer(options.now ?? (() => performance.now()));
  const events: RunReport["events"] = [];
  const emit = (event: JournalEvent) => events.push({ event, at: clock() });
  const startedAt = clock(), id = crypto.randomUUID().replace(/-/g, "");
  const runtime = createRuntime({ tracer, emit, policy: options.policy ?? (options.chaos ? { ...POLICY, timeoutMs: 250 } : POLICY), fault: options.chaos && chaosFaults(options.chaos.seed, options.chaos.rate) });
  const bills = billsToRun(state), results: BillResult[] = [];
  emit({ type: "run_started", run: id, bills: bills.length, chaos: !!options.chaos });
  const root = tracer.start("run", "Supervisor", null, { bills: bills.length, chaos: !!options.chaos });

  for (const invoice of bills) {
    const span = tracer.start("bill", "Supervisor", root.id, { bill: invoice.id });
    const job: BillJob = { state, invoice };
    let degraded = false, findingIds: string[] = [];

    const decide = async (): Promise<Omit<BillResult, "invoiceId" | "degraded">> => {
      const escalate = (agent: string, why: string) => ({ verdict: "escalated" as const, reasons: [`${agent} could not finish (${why}). Check this bill yourself.`] });
      const sealed = await runtime.call(intake, job, invoice.id, span.id);
      if (!sealed.ok) return escalate(intake.name, sealed.error);
      const verified = await runtime.call(verifier, job, invoice.id, span.id);
      if (!verified.ok) return escalate(verifier.name, verified.error);
      const audit = await runtime.call(auditor, job, invoice.id, span.id);
      if (!audit.ok) return escalate(auditor.name, audit.error);
      const guard = await runtime.call(paymentGuard, job, invoice.id, span.id);
      if (!guard.ok) return escalate(paymentGuard.name, guard.error);
      degraded = audit.degraded;
      const findings = audit.value.findings;
      findingIds = findings.map((f) => f.id);
      const draftJob = { ...job, findings };
      const review = await runtime.call(reviewer, draftJob, invoice.id, span.id);
      if (!review.ok) return escalate(reviewer.name, review.error);
      if (review.value.problems.length) return { verdict: "escalated", reasons: review.value.problems };

      const holds = [...guard.value.holds, ...(verified.value.held.length ? [`Not verified: ${verified.value.held.join(", ")}.`] : [])];
      const reasons = [...holds, ...findings.map((f) => f.title)];
      if (holds.length) return { verdict: "needs_you", reasons };
      if (!findings.length) return degraded
        ? { verdict: "needs_you", reasons: ["Only the quick checks ran, so this bill is not marked clear."] }
        : { verdict: "clear", reasons: [] };
      const drafted = await runtime.call(drafter, draftJob, invoice.id, span.id);
      if (!drafted.ok) return escalate(drafter.name, drafted.error);
      degraded ||= drafted.degraded;
      return { verdict: "draft_ready", reasons, draft: drafted.value.draft };
    };

    const result: BillResult = { invoiceId: invoice.id, ...(await decide()), degraded };
    results.push(result);
    emit({ type: "decided", bill: invoice.id, verdict: result.verdict, degraded, findings: findingIds });
    span.end(result.verdict === "escalated" ? "error" : "ok", { verdict: result.verdict });
    options.onProgress?.(results.length, bills.length);
    await new Promise((r) => setTimeout(r, 0)); // let the screen paint between bills
  }

  emit({ type: "run_finished", run: id, counts: countVerdicts(results) });
  root.end();
  return { id, startedAt, chaos: !!options.chaos, results, spans: tracer.spans, events };
}

export function countVerdicts(results: readonly BillResult[]): Record<Verdict, number> {
  const counts: Record<Verdict, number> = { clear: 0, draft_ready: 0, needs_you: 0, escalated: 0 };
  for (const r of results) counts[r.verdict]++;
  return counts;
}
