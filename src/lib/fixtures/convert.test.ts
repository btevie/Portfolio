import { describe, expect, it } from "vitest";
import { figure, fromCord, fromSroie } from "./convert";
import { privacyProblems } from "./privacy";
import { fixtureSchema } from "./schema";

const q = (x1: number, y1: number) => ({ x1, y1 });
describe("external converters (on made-up samples of each format)", () => {
  it("reads figures for both kinds of currency", () => {
    expect([figure("45,500", 0), figure("1.234,56", 2), figure("12.00", 2), figure("-3.50", 2), figure("free", 2)]).toEqual([4_550_000, 123_456, 1200, -350, null]);
  });
  it("turns a CORD annotation into rows in reading order", () => {
    const f = fromCord("7", { gt_parse: { menu: [{ price: "20,000" }], total: { total_price: "20,000" } }, valid_line: [{ words: [{ text: "20,000", quad: q(200, 51) }, { text: "Kopi", quad: q(10, 50) }] }] })!;
    expect(fixtureSchema.parse(f)).toMatchObject({ input: { text: "Kopi 20,000" }, expectedSignedLineCents: [2_000_000], expectedTotalDueCents: 2_000_000, status: "needs-review" });
    expect(fromCord("8", { gt_parse: {} })).toBeNull();
  });
  it("turns SROIE boxes into a total-only case", () => {
    const f = fromSroie("X1", "10,10,0,0,0,0,0,0,TOTAL\n90,11,0,0,0,0,0,0,9.90", { total: "9.90" })!;
    expect(f).toMatchObject({ id: "sroie-x1", input: { text: "TOTAL 9.90" }, expectedSignedLineCents: null, expectedTotalDueCents: 990 });
  });
  it("catches private details and lets demo text through", () => {
    expect(privacyProblems("IBAN NL91 ABNA 0417 1643 00")).toContain("iban");
    expect(privacyProblems("jo@real-mail.nl, +31 6 12345678, 1012 AB, Kerkstraat 5")).toEqual(expect.arrayContaining(["email", "phone", "postcode", "street address"]));
    expect(privacyProblems("Invoice 2026-10-05 total 1,250.50 billing@example.com")).toEqual([]);
  });
});
