import { describe, expect, it } from "vitest";
import { applyPhrases, cleanLine, DEFAULT_WORKSPACE, isPersonalised, LIMITS, parseWorkspace } from "./workspace";
import { buildDisputeKit } from "./dispute-kit";

describe("workspace parsing", () => {
  it("falls back to the defaults for empty, broken or hostile storage", () => {
    for (const raw of ["", "{", "null", "[]", '"x"', '{"mood":"evil","accent":"red"}']) expect(parseWorkspace(raw)).toEqual(DEFAULT_WORKSPACE);
  });
  it("keeps valid choices and cleans the text", () => {
    const w = parseWorkspace(JSON.stringify({ mood: "cheerful", accent: "mint", owlName: " Hoot‮  ", signoff: "Warmly,", opener: "a\u0000b\nc" }));
    expect(w).toMatchObject({ mood: "cheerful", accent: "mint", owlName: "Hoot", signoff: "Warmly", opener: "a b c" });
  });
  it("strips control, bidi and zero-width characters, and caps length", () => {
    expect(cleanLine("a​b‮c⁦d\t\n e", 50)).toBe("a b c d e");
    expect(cleanLine("x".repeat(500), LIMITS.opener)).toHaveLength(LIMITS.opener);
    expect(cleanLine(42, 10)).toBe("");
  });
  it("knows when it is still the starting workspace", () => {
    expect(isPersonalised(DEFAULT_WORKSPACE)).toBe(false);
    expect(isPersonalised({ ...DEFAULT_WORKSPACE, accent: "blush" })).toBe(true);
  });
});

describe("applyPhrases", () => {
  const msg = ["Subject: Query", "", "Hello Acme team,", "", "Expected: €10.00 · Invoiced: €12.50", "", "I'm happy to share my records.", "Thank you,", "Sam"].join("\n");
  it("does nothing without saved phrases or without the standard greeting", () => {
    expect(applyPhrases(msg, { opener: "", closer: "", signoff: "" })).toBe(msg);
    expect(applyPhrases("Dear Acme,\nThank you,", { opener: "Hi", closer: "", signoff: "" })).toBe("Dear Acme,\nThank you,");
  });
  it("adds opener, closer and sign-off as their own lines", () => {
    const out = applyPhrases(msg, { opener: "I value working with you.", closer: "Please reply by email.", signoff: "Warmly" }).split("\n");
    expect(out[out.indexOf("Hello Acme team,") + 2]).toBe("I value working with you.");
    expect(out.slice(-4)).toEqual(["Please reply by email.", "", "Warmly,", "Sam"]);
  });
  it("leaves every figure line exactly as drafted", () => {
    const out = applyPhrases(msg, { opener: "Hi", closer: "Bye", signoff: "" });
    expect(out).toContain("Expected: €10.00 · Invoiced: €12.50");
    expect(out.replace(/Hi|Bye/g, "").match(/[\d.,]+/g)).toEqual(msg.match(/[\d.,]+/g));
  });
  it("works on a real drafted dispute kit without touching amounts", () => {
    const inv = { id: "i", number: "1042", vendorName: "Acme", date: "2026-01-02", dueDate: "2026-02-01", currency: "EUR", total: "121.00", paymentStatus: "unpaid", lineItems: [] } as never;
    const f = { id: "f", ruleId: "price_history", title: "Price up", explanation: "Higher than before.", expected: "€10.00", actual: "€12.50", difference: "€2.50", amountAtRisk: "2.50", evidence: [] } as never;
    const kit = buildDisputeKit(inv, f, undefined, "Sam");
    const out = applyPhrases(kit.message, { opener: "Thanks in advance.", closer: "", signoff: "Best" });
    expect(out).toContain("Thanks in advance.");
    expect(out).toContain("Price up:\n  Billed: €12.50\n  Expected: €10.00\n  Difference: +€2.50");
    expect(out.replace("\n\nThanks in advance.", "").replace("Best,", "Thank you,")).toBe(kit.message);
  });
});
