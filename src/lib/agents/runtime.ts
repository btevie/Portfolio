/**
 * How one agent is called: time limit, output check, retry with backoff, circuit breaker, then a simpler fallback.
 * The time limit stops waiting on async work; it cannot interrupt a synchronous function that is already running.
 */
import type { Tracer } from "./trace";

export interface Agent<I, O> {
  name: string;
  run: (input: I) => O | Promise<O>;
  /** Rejects output that must not be passed on. A rejected output counts as a failure. */
  check: (output: O, input: I) => boolean;
  fallback?: (input: I) => O | Promise<O>;
}

export type Fault = "throw" | "hang" | "garbage";
export interface Policy {
  attempts: number;
  timeoutMs: number;
  backoffMs: number;
  /** Failures in a row before the agent is no longer asked. */
  breakerAfter: number;
  /** Calls sent straight to the fallback before the agent is tried once more. */
  breakerCooldown: number;
}
export const POLICY: Policy = { attempts: 3, timeoutMs: 2000, backoffMs: 20, breakerAfter: 4, breakerCooldown: 3 };

export type Event =
  | { type: "attempt_failed"; agent: string; bill: string; attempt: number; error: string }
  | { type: "fallback_used"; agent: string; bill: string }
  | { type: "breaker_opened"; agent: string; bill: string }
  | { type: "agent_gave_up"; agent: string; bill: string };

export type Outcome<O> = { ok: true; value: O; degraded: boolean } | { ok: false; error: string };

export interface Runtime {
  call: <I, O>(agent: Agent<I, O>, input: I, bill: string, parentId: string) => Promise<Outcome<O>>;
}

export function createRuntime(deps: { tracer: Tracer; emit: (e: Event) => void; policy?: Policy; fault?: (agent: string) => Fault | null; sleep?: (ms: number) => Promise<unknown> }): Runtime {
  const { tracer, emit, fault } = deps, policy = deps.policy ?? POLICY;
  const sleep = deps.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const breakers = new Map<string, { failures: number; skip: number }>();

  async function once<I, O>(agent: Agent<I, O>, fn: (i: I) => O | Promise<O>, input: I, injected: Fault | null): Promise<O> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const work = (async () => {
        if (injected === "throw") throw new Error("injected crash");
        if (injected === "hang") return new Promise<O>(() => {});
        if (injected === "garbage") return undefined as O;
        return fn(input);
      })();
      const value = await Promise.race([work, new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error(`no answer in ${policy.timeoutMs} ms`)), policy.timeoutMs); })]);
      if (value === undefined || !agent.check(value, input)) throw new Error("output failed its check");
      return value;
    } finally { clearTimeout(timer); }
  }

  return {
    async call(agent, input, bill, parentId) {
      const b = breakers.get(agent.name) ?? { failures: 0, skip: 0 };
      breakers.set(agent.name, b);
      let error = "circuit open";
      if (b.skip > 0) b.skip--;
      else {
        // After a cooldown the breaker is half-open: one probe, and one failure opens it again.
        const tries = b.failures >= policy.breakerAfter ? 1 : policy.attempts;
        for (let n = 1; n <= tries; n++) {
          const span = tracer.start("attempt", agent.name, parentId, { attempt: n });
          try {
            const value = await once(agent, agent.run, input, fault?.(agent.name) ?? null);
            b.failures = 0; span.end();
            return { ok: true, value, degraded: false };
          } catch (e) {
            error = e instanceof Error ? e.message : String(e);
            span.end("error", { error });
            emit({ type: "attempt_failed", agent: agent.name, bill, attempt: n, error });
            if (++b.failures >= policy.breakerAfter) { b.skip = policy.breakerCooldown; emit({ type: "breaker_opened", agent: agent.name, bill }); break; }
            if (n < tries) await sleep(policy.backoffMs * 2 ** (n - 1));
          }
        }
      }
      if (agent.fallback) {
        const span = tracer.start("fallback", agent.name, parentId);
        try {
          const value = await once(agent, agent.fallback, input, null);
          span.end(); emit({ type: "fallback_used", agent: agent.name, bill });
          return { ok: true, value, degraded: true };
        } catch (e) {
          error = e instanceof Error ? e.message : String(e);
          span.end("error", { error });
        }
      }
      emit({ type: "agent_gave_up", agent: agent.name, bill });
      return { ok: false, error };
    },
  };
}
