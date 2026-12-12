import { describe, expect, it } from "vitest";
import { invoice, line } from "./audit/eval/fixtures";
import { byImpact, hiddenSummary, impactOf, isHidden, lineCues, refsOf, scanTiers, toScaled, trapOf } from "./hidden-findings";
import type { AuditFinding, Confidence, RuleId } from "./types";

const inv = invoice({ id: "i1", lines: [line("Plan", "1", "10.00"), line("Hosting", "3", "20.00")] });
const F = (key: string, ruleId: RuleId, amount = "5.00", confidence: Confidence = "high", o: Partial<AuditFinding> = {}): AuditFinding => ({
  id: `i1:${ruleId}${key ? `:${key}` : ""}`, invoiceId: "i1", ruleId, classification: "REVIEW_NEEDED", severity: "medium", title: key || ruleId, explanation: "", expected: "", actual: "",
  difference: "", evidence: [], confidence, confidenceReason: "", uncertainty: "", recommendedAction: "", amountAtRisk: amount, ...o,
});

describe("what counts as hidden", () => {
  it("leaves headline figures alone and surfaces buried ones", () => {
    expect(isHidden(F("total", "arithmetic"))).toBe(false);
    expect(isHidden(F("subtotal", "arithmetic"))).toBe(false);
    expect(isHidden(F("increase", "price_history"))).toBe(false);
    expect(isHidden(F("exact-b", "duplicate_invoice"))).toBe(false);
    expect(isHidden(F("line-l1", "arithmetic"))).toBe(true);
    expect(isHidden(F("trap-handling-l2", "unexpected_fee"))).toBe(true);
    expect(isHidden(F("estimate-e1-99213", "unexpected_fee"))).toBe(true);
    expect(isHidden(F("eob-total-paid", "arithmetic"))).toBe(true);
    expect(isHidden(F("cusum-regime-shift", "price_history"))).toBe(true);
  });
  it("never counts informational notes", () => expect(isHidden(F("line-l1", "arithmetic", "0.00", "high", { informational: true }))).toBe(false));
});

describe("plain reason badge", () => {
  it.each([
    ["line-l2", "arithmetic", "quantity"], ["units-x", "arithmetic", "quantity"], ["forensic-round-l1", "price_history", "rounding"], ["salami", "duplicate_invoice", "repeat"], ["binomial-rounding-bias", "price_history", "rounding"],
    ["trap-admin-l1", "unexpected_fee", "fee"], ["late-fee-l1", "unexpected_fee", "fee"], ["fake-credit-c1", "arithmetic", "sign"], ["uncredited-insurer-payment", "arithmetic", "sign"],
  ] as const)("%s → %s", (key, rule, kind) => expect(trapOf(F(key, rule))?.kind).toBe(kind));
  it("gives nothing to a plain headline finding", () => expect(trapOf(F("total", "arithmetic"))).toBeNull());
});

describe("cross-reference pills", () => {
  it("names what the bill was checked against, in a fixed order", () => {
    expect(refsOf(F("rate-change", "price_history"))).toEqual(["prior"]);
    expect(refsOf(F("estimate-e1-99213", "unexpected_fee"))).toEqual(["estimate"]);
    expect(refsOf(F("eob-total-resp", "arithmetic"))).toEqual(["eob"]);
    expect(refsOf(F("uncredited-insurer-payment", "arithmetic"))).toEqual(["eob"]);
    expect(refsOf(F("rate-r1-l1", "contract_rate"))).toEqual(["contract"]);
    expect(refsOf(F("total", "arithmetic"))).toEqual([]);
  });
});

describe("bill card summary", () => {
  const fs = [F("total", "arithmetic", "99.00"), F("trap-admin-l1", "unexpected_fee", "4.00"), F("estimate-e1-x", "unexpected_fee", "40.00"), F("line-l2", "arithmetic", "40.00", "low"), F("eob-total-paid", "arithmetic", "7.00"), F("forensic-round-l1", "price_history", "1.00")];
  it("counts only hidden ones, sums exactly, previews the biggest first", () => {
    const s = hiddenSummary(fs)!;
    expect(s.count).toBe(5);
    expect(s.amount).toBe("92.00");
    expect(s.preview.map((p) => p.id)).toEqual(["i1:unexpected_fee:estimate-e1-x", "i1:arithmetic:line-l2", "i1:arithmetic:eob-total-paid"]); // 40, 12 (40×0.3), 7
    expect(s.more).toBe(2);
    expect(s.preview[0].refs).toEqual(["estimate"]);
  });
  it("is null when nothing is buried", () => expect(hiddenSummary([F("total", "arithmetic")])).toBeNull());
  it("does not depend on input order", () => expect(hiddenSummary([...fs].reverse())).toEqual(hiddenSummary(fs)));
  it("adds cents without float drift", () => expect(hiddenSummary([F("line-l1", "arithmetic", "0.10"), F("line-l2", "arithmetic", "0.20")])!.amount).toBe("0.30"));
});

describe("impact ordering", () => {
  it("is amount × confidence, exactly", () => {
    expect(toScaled("1.005").toFixed(0)).toBe("10050");
    expect(impactOf(F("a", "arithmetic", "100.00", "low")).toFixed(0)).toBe("300000000") // 100.00 → 1,000,000 × 300‰;
    const sorted = [F("a", "arithmetic", "100.00", "low"), F("b", "arithmetic", "40.00", "high"), F("c", "arithmetic", "40.00", "high")].sort(byImpact);
    expect(sorted.map((f) => f.title)).toEqual(["b", "c", "a"]); // 40 = 40 > 30, tie by id
  });
});

describe("line badges", () => {
  it("attaches reason and pills to the flagged line only", () => {
    const [l1, l2] = inv.lineItems;
    const cues = lineCues(inv, [F(`line-${l2.id}`, "arithmetic", "5.00"), F(`estimate-e1-${l1.id}x`, "unexpected_fee", "3.00")]);
    expect(Object.keys(cues)).toEqual([l2.id]);
    expect(cues[l2.id].trap?.kind).toBe("quantity");
  });
  it("skips lines whose findings carry no quiet signal", () => {
    expect(lineCues(inv, [F(`increase-${inv.lineItems[0].id}`, "tax")])).toEqual({});
  });
});

describe("scan tiers", () => {
  const item = (f: AuditFinding) => ({ id: f.id, finding: f });
  it("marks the money that matters and quiets the rest", () => {
    const big = F("a", "arithmetic", "100.00"), mid = F("b", "arithmetic", "30.00"), small = F("c", "arithmetic", "2.00"), none = F("d", "arithmetic", "0.00");
    const t = scanTiers([big, mid, small, none].map(item));
    expect([t.get(big.id), t.get(mid.id), t.get(small.id), t.get(none.id)]).toEqual(["top", "top", "standard", "quiet"]);
  });
  it("always lifts a changed payee account", () => {
    const payee = F("iban-swap-NL00", "arithmetic", "0.00"), big = F("a", "arithmetic", "500.00");
    expect(scanTiers([big, payee].map(item)).get(payee.id)).toBe("top");
  });
  it("one finding is its own top", () => expect(scanTiers([item(F("a", "arithmetic", "1.00"))]).get("i1:arithmetic:a")).toBe("top"));
});
