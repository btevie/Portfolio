import { describe, expect, it, vi } from "vitest";
import { createSeedState } from "./seed";
import type { AppState } from "../types";

vi.setConfig({ testTimeout: 90000 });
let cur: AppState;
let deepVal: unknown = null;
const effects: (() => unknown)[] = [];
vi.mock("react", () => ({
  useMemo: (f: () => unknown) => f(),
  useState: (i: unknown) => [deepVal ?? i, (v: unknown) => { deepVal = v; }],
  useEffect: (f: () => unknown) => { effects.push(f); },
}));
vi.mock("./store", () => ({ useAppState: () => cur }));

describe("S7 whilePending stale after settings change", () => {
  it("provisional findings reflect new settings", async () => {
    const { useAudited, TWO_STAGE_FROM } = await import("./hooks");
    const { auditAll } = await import("./selectors");
    const seed = createSeedState();
    const invoices = Array.from({ length: TWO_STAGE_FROM + 1 }, (_, n) => ({ ...seed.invoices[n % seed.invoices.length], id: `inv-${n}` }));
    const A: AppState = { ...seed, invoices };
    cur = A;
    let r = useAudited();                       // stage 1, starts deep audit
    effects.splice(0).forEach((f) => f());
    await new Promise((res) => setTimeout(res, 500)); // deep audit lands
    r = useAudited();
    const count = (a: Record<string, { findings: unknown[] }>) => Object.values(a).reduce((n, x) => n + x.findings.length, 0);
    const before = count(r.audits as never);
    // settings change, same invoice objects: every rule off -> fresh audit has zero findings
    const allRules = Array.from(new Set(Object.values(r.audits).flatMap((x) => x.findings.map((f) => (f as { ruleId: string }).ruleId))));
    const B: AppState = { ...A, settings: { ...A.settings, disabledRules: allRules as never } };
    cur = B; deepVal = null;
    r = useAudited();
    const shown = count(r.audits as never), fresh = count(auditAll(B) as never);
    expect(shown).toBe(fresh);
  });
});
