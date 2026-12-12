import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CuePills, HiddenFindings } from "@/components/hidden-findings";
import { hiddenSummary, refsOf, trapOf } from "./hidden-findings";
import type { AuditFinding } from "./types";

const F = (key: string, ruleId: AuditFinding["ruleId"], amount: string): AuditFinding => ({
  id: `i1:${ruleId}:${key}`, invoiceId: "i1", ruleId, classification: "REVIEW_NEEDED", severity: "medium", title: `T ${key}`, explanation: "", expected: "", actual: "", difference: "",
  evidence: [], confidence: "high", confidenceReason: "", uncertainty: "", recommendedAction: "", amountAtRisk: amount,
});

describe("hidden findings on screen", () => {
  it("shows the count, exact money, previews with reason and pills, and the overflow", () => {
    const fs = [F("trap-admin-l1", "unexpected_fee", "4.00"), F("estimate-e1-x", "unexpected_fee", "40.00"), F("line-l2", "arithmetic", "9.00"), F("eob-total-paid", "arithmetic", "7.00")];
    const html = renderToStaticMarkup(h(HiddenFindings, { invoiceId: "i1", summary: hiddenSummary(fs), currency: "EUR" }));
    expect(html).toContain('data-testid="hidden-findings"');
    expect(html).toContain("4 hidden findings");
    expect(html).toMatch(/T estimate-e1-x[\s\S]*T line-l2[\s\S]*T eob-total-paid/); // biggest first
    expect(html).toContain("vs. estimate");
    expect(html).toContain("Quantity or unit off");
    expect(html).toContain("1 more on the bill");
    expect(html).not.toContain("T trap-admin-l1"); // behind "more"
  });
  it("renders nothing for a clean bill", () => expect(renderToStaticMarkup(h(HiddenFindings, { invoiceId: "i1", summary: null, currency: "EUR" }))).toBe(""));
  it("renders reason and compare tags, and nothing when there are none", () => {
    const f = F("trap-admin-l1", "unexpected_fee", "4.00");
    const html = renderToStaticMarkup(h(CuePills, { trap: trapOf(f), refs: [...refsOf(F("eob-total-resp", "arithmetic", "1.00")), "prior"] }));
    expect(html).toContain("Tucked-in fee"); expect(html).toContain("vs. EOB"); expect(html).toContain("vs. prior bill");
    expect(renderToStaticMarkup(h(CuePills, { trap: null, refs: [] }))).toBe("");
  });
});
