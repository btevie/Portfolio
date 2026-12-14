import { describe, expect, it } from "vitest";
import { createSeedState } from "./seed";
import { auditAll, openFindings, isOpen } from "./selectors";
import { earlierSameVendor, isEarlier } from "../audit/history";
import { vendorGraphFindings } from "../audit/vendor-graph";
import { vendorGraphFindings as vendorGraphRef } from "./testref/vendor-graph-ref";
import { normalizeVendor, parseISO } from "../audit/normalize";
import { DEFAULT_CONFIG, type AuditContext } from "../audit/types";
import { synth } from "./testref/synth";
import { buildChain, sha256Sync, verifyChain } from "../tamper-log";
import type { Invoice } from "../types";

describe("perf refactors are behaviour-identical", () => {
  const invoices = synth(400, 6);
  const ctx = { today: "2026-01-01", invoices, baseline: undefined, contractRates: [], vendor: undefined, config: DEFAULT_CONFIG } as unknown as AuditContext;

  it("earlierSameVendor matches the old filter+sort", () => {
    for (const inv of invoices) {
      const v = normalizeVendor(inv.vendorName);
      const naive = invoices.filter((o) => o.id !== inv.id && normalizeVendor(o.vendorName) === v && o.currency === inv.currency && isEarlier(o, inv))
        .sort((a, b) => (parseISO(a.date) ?? 0) - (parseISO(b.date) ?? 0) || a.createdAt - b.createdAt || a.id.localeCompare(b.id));
      expect(earlierSameVendor(inv, ctx).map((o) => o.id)).toEqual(naive.map((o) => o.id));
    }
  });

  it("vendor-graph windowed search gives the same findings as the full scan", () => {
    // cross-vendor matches need the same amount and shared words; make some by renaming vendors on a subset
    const list = invoices.map((i, k) => (k % 7 === 0 ? { ...i, vendorName: `${i.vendorName} B.V.`, number: invoices[k + 1]?.number ?? i.number } : i));
    const c = { ...ctx, invoices: list } as AuditContext;
    let found = 0;
    for (const inv of list) {
      const a = vendorGraphFindings(inv, c), b = vendorGraphRef(inv, c);
      expect(a.map((f) => f.id + f.title)).toEqual(b.map((f) => f.id + f.title));
      found += a.length;
    }
    expect(found).toBeGreaterThan(0);
  });

  it("openFindings equals a naive per-finding computation, with dismissed fee signatures applied", () => {
    const state = createSeedState();
    const audits = auditAll(state);
    const all = Object.values(audits).flatMap((a) => a.findings);
    const fee = all.find((f) => f.ruleId === "unexpected_fee");
    const s2 = fee ? { ...state, decisions: { ...state.decisions, [fee.id]: "dismissed" as const } } : state;
    const naive = all.filter((f) => !f.informational && s2.decisions[f.id] !== "dismissed" && !s2.recovery.some((r) => r.findingId === f.id && ["recovered", "credit_issued", "dismissed"].includes(r.status)));
    const got = openFindings(s2, audits);
    for (const f of got) expect(naive).toContain(f); // signatures may only remove more, never add
    expect(got.every((f) => isOpen(s2, f, audits))).toBe(true);
  });
});

describe("ledger", () => {
  it("sha256Sync matches known vectors", () => {
    expect(sha256Sync("")).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    expect(sha256Sync("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    expect(sha256Sync("abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq")).toBe("248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1");
  });
  it("buildChain is stable across calls (memoised) and detects change", () => {
    const st = createSeedState();
    const a = buildChain(st), b = buildChain(st);
    expect(b).toEqual(a);
    expect(verifyChain(st, a)).toEqual({ ok: true });
    const changed = { ...st, invoices: [{ ...st.invoices[0], total: "9999.99" }, ...st.invoices.slice(1)] };
    expect(verifyChain(changed, a)).toEqual({ ok: false, reason: "changed" });
  });
});
