import { describe, expect, it } from "vitest";
import { parseText } from "../parsers";
import { GOLDEN } from "./bills";

describe("golden bills: extraction matches what a human reads", () => {
  for (const g of GOLDEN) {
    it(g.name, () => {
      const r = parseText(g.text, "EUR");
      if (g.expect.vendorName) expect(r.vendorName).toBe(g.expect.vendorName);
      if (g.expect.number) expect(r.number).toBe(g.expect.number);
      expect(r.total).toBe(g.expect.total);
      if (g.expect.lines) expect(r.lines).toHaveLength(g.expect.lines);
    });
  }
});
