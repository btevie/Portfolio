/** Spans and per-agent metrics for one run. Held in memory and exported on request; nothing is sent anywhere. */
export interface Span {
  id: string;
  parentId: string | null;
  name: string;
  agent: string;
  /** Milliseconds from the start of the run. */
  start: number;
  end: number;
  status: "ok" | "error";
  attrs: Record<string, string | number | boolean>;
}

export function createTracer(now: () => number) {
  const t0 = now(), spans: Span[] = [];
  return {
    spans,
    start(name: string, agent: string, parentId: string | null, attrs: Span["attrs"] = {}) {
      const span: Span = { id: (spans.length + 1).toString(16).padStart(16, "0"), parentId, name, agent, start: now() - t0, end: now() - t0, status: "ok", attrs };
      spans.push(span);
      return {
        id: span.id,
        end(status: Span["status"] = "ok", more: Span["attrs"] = {}) { span.end = now() - t0; span.status = status; Object.assign(span.attrs, more); },
      };
    },
  };
}
export type Tracer = ReturnType<typeof createTracer>;

export interface AgentMetrics { agent: string; attempts: number; errors: number; fallbacks: number; p50: number; p95: number }

/** Nearest-rank percentile of a sorted list. */
const pick = (sorted: number[], p: number) => (sorted.length ? sorted[Math.max(0, Math.ceil(p * sorted.length) - 1)] : 0);

export function metrics(spans: readonly Span[]): AgentMetrics[] {
  const by = new Map<string, Span[]>();
  for (const s of spans) if (s.name === "attempt" || s.name === "fallback") by.set(s.agent, [...(by.get(s.agent) ?? []), s]);
  return [...by].map(([agent, list]) => {
    const ms = list.map((s) => s.end - s.start).sort((a, b) => a - b);
    return { agent, attempts: list.length, errors: list.filter((s) => s.status === "error").length, fallbacks: list.filter((s) => s.name === "fallback").length, p50: pick(ms, 0.5), p95: pick(ms, 0.95) };
  });
}

/** OpenTelemetry's OTLP/JSON trace shape, so a run opens in Jaeger, Tempo and the like. */
export function toOtlp(spans: readonly Span[], traceId: string, startedAt: string) {
  const base = BigInt(Date.parse(startedAt)) * BigInt(1_000_000);
  const nanos = (ms: number) => String(base + BigInt(Math.round(ms * 1000)) * BigInt(1000));
  return {
    resourceSpans: [{
      resource: { attributes: [{ key: "service.name", value: { stringValue: "overbill-agents" } }] },
      scopeSpans: [{
        scope: { name: "overbill.agents" },
        spans: spans.map((s) => ({
          traceId, spanId: s.id, ...(s.parentId ? { parentSpanId: s.parentId } : {}), name: `${s.agent} ${s.name}`, kind: 1,
          startTimeUnixNano: nanos(s.start), endTimeUnixNano: nanos(s.end), status: { code: s.status === "ok" ? 1 : 2 },
          attributes: Object.entries(s.attrs).map(([key, v]) => ({ key, value: typeof v === "boolean" ? { boolValue: v } : typeof v === "number" ? { doubleValue: v } : { stringValue: v } })),
        })),
      }],
    }],
  };
}
