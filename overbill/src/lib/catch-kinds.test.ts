import { describe, expect, it } from "vitest";
import { createSeedState } from "./data/seed";
import { auditAll, openFindings } from "./data/selectors";
import { catchGroups, catchKind, catchMoment, isSevereCatch } from "./catch-kinds";
import { D } from "./audit/money";
import type { AuditFinding } from "./types";

const base = openFindings(createSeedState(), auditAll(createSeedState()))[0];
const f = (id: string, ruleId: AuditFinding["ruleId"], over: Partial<AuditFinding> = {}): AuditFinding => ({ ...base, id, ruleId, informational: undefined, amountAtRisk: "10.00", severity: "medium", classification: "REVIEW_NEEDED" as AuditFinding["classification"], ...over });
const fmt = (a: string) => `€${a}`;

describe("catch kinds", () => {
  it("tells the real finding types apart", () => {
    expect(catchKind(f("i:duplicate_invoice:exact-x", "duplicate_invoice"))).toBe("duplicate");
    expect(catchKind(f("i:price_history:rate-creep-l1", "price_history"))).toBe("price");
    expect(catchKind(f("i:tax:rate-drift", "tax"))).toBe("tax");
    expect(catchKind(f("i:dates:short-cycle", "dates"))).toBe("cycle");
    expect(catchKind(f("i:dates:invalid", "dates"))).toBe("dates");
    expect(catchKind(f("i:arithmetic:total", "arithmetic"))).toBe("math");
    expect(catchKind(f("i:unexpected_fee:surcharge-new-l", "unexpected_fee"))).toBe("fee");
    expect(catchKind(f("i:contract_rate:rate-1", "contract_rate"))).toBe("contract");
    expect(catchKind(f("i:iban-swap", "price_history"))).toBe("payee");
    expect(catchKind(f("i:reverse-charge-missing", "tax"))).toBe("tax");
  });
  it("sums exact cents per kind with no float drift", () => {
    const g = catchGroups([f("a:price_history:x", "price_history", { amountAtRisk: "0.10" }), f("b:price_history:y", "price_history", { amountAtRisk: "0.20" }), f("c:tax:amount", "tax", { amountAtRisk: "5.00" })]);
    expect(g.find((x) => x.kind === "price")?.amount).toBe("0.30");
    expect(g[0].kind).toBe("tax");
  });
  it("leaves out notices and keeps payee changes first and severe", () => {
    const g = catchGroups([f("a:iban-swap", "price_history", { amountAtRisk: "0.00" }), f("b:tax:amount", "tax", { amountAtRisk: "99.00" }), f("n:dates:invalid", "dates", { informational: true })]);
    expect(g.map((x) => x.kind)).toEqual(["payee", "tax"]);
    expect(g[0].severe).toBe(true);
  });
  it("only a large likely-error price rise or a payee change is severe", () => {
    expect(isSevereCatch(f("a:price_history:x", "price_history", { severity: "high", classification: "LIKELY_ERROR" }))).toBe(true);
    expect(isSevereCatch(f("a:price_history:x", "price_history", { severity: "medium" }))).toBe(false);
    expect(isSevereCatch(f("a:tax:amount", "tax", { severity: "high", classification: "LIKELY_ERROR" }))).toBe(false);
  });
  it("makes no moment from nothing real, and reports the true total", () => {
    expect(catchMoment([], fmt)).toBeNull();
    expect(catchMoment([f("a:dates:invalid", "dates", { amountAtRisk: "0.00" })], fmt)).toBeNull();
    const m = catchMoment([f("a:tax:amount", "tax", { amountAtRisk: "12.30" }), f("b:arithmetic:total", "arithmetic", { amountAtRisk: "0.20" })], fmt)!;
    expect(m.severe).toBe(false);
    expect(D(m.amount).toFixed(2)).toBe("12.50");
    expect(m.message).toContain("€12.50");
  });
  it("a changed payee is calm, firm and names no prize", () => {
    const m = catchMoment([f("a:iban-swap", "price_history", { amountAtRisk: "0.00" })], fmt)!;
    expect(m.severe).toBe(true);
    expect(m.message).toMatch(/check it before you pay/);
  });
});
