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

describe("VAT registration numbers", () => {
  it.each(["BTW-nr NL8123.45.678.B01", "BTW nummer: NL812345678B01", "VAT No. GB 123 4567 89", "USt-IdNr. DE123456789"])("%s is not added to the tax", (id) => {
    const e = parseText(`Shop\n${id}\nWidget 100,00\nBTW 21% 21,00\nTotaal 121,00 EUR`, "EUR");
    expect(e.taxAmount).toBe("21.00");
    expect(e.lines).toHaveLength(1);
  });
  it("the energy example reads the printed VAT", () => {
    expect(parseText(MESSY_EXAMPLES.find((x) => x.label.startsWith("An energy"))!.text, "EUR").taxAmount).toBe("28.80");
  });
});
