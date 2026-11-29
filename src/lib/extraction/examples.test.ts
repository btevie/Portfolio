import { describe, expect, it } from "vitest";
import { MESSY_EXAMPLES, parseText } from "./parsers";

describe("messy examples", () => {
  it.each(MESSY_EXAMPLES.map((x) => [x.label, x.text]))("%s reads without crashing and finds a total", (_l, text) => {
    const e = parseText(text, "EUR");
    expect(e.vendorName.length).toBeGreaterThan(2);
    expect(Number(e.total)).toBeGreaterThan(0);
  });
  it("reads the Dutch decimal commas", () => {
    const e = parseText(MESSY_EXAMPLES.find((x) => x.label.startsWith("A phone plan"))!.text, "EUR");
    expect(e.total).toBe("20.51");
  });
});
