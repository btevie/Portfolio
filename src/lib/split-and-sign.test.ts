import { describe, expect, it } from "vitest";
import { scaleAnchors } from "./extraction/column-bind";
import { missingFromImage } from "./extraction/cross-modal";
import { stitchPages } from "./extraction/stitch-pages";
import type { ExtractedInvoice } from "./extraction/types";

describe("a row name that repeats at every page edge", () => {
  it("is kept when its figures start the next page", () => {
    const p1 = ["Acme", "Rent 1 5.00 5.00", "Monthly service", "Page 1 of 2"];
    const p2 = ["Acme", "1 4.00 4.00", "Gadget 1 7.00 7.00", "Monthly service", "Page 2 of 2"];
    expect(stitchPages([p1, p2]).lines).toContain("Monthly service  1 4.00 4.00");
  });
  it("is kept when the whole wrapped row opens a page", () => {
    const p1 = ["Acme", "Hosting plan", "1 5.00 5.00", "Gadget 1 7.00 7.00"];
    const p2 = ["Acme", "Hosting plan", "1 4.00 4.00", "Total 16.00"];
    const out = stitchPages([p1, p2]).lines;
    expect(out.filter((l) => l === "Hosting plan")).toHaveLength(2);
  });
});

describe("signs in the second reading", () => {
  const e = (total: string, line: string) => ({ currency: "EUR", total, lines: [{ total: line }] }) as unknown as ExtractedInvoice;
  it("flags a charge the page shows as taken off", () => {
    for (const shown of ["-5.00", "5.00-", "(5.00)", "5.00 CR"]) expect(missingFromImage(e("20.00", "5.00"), `Item ${shown}\nTotal 20.00`)?.lines).toEqual(["5.00"]);
  });
  it("accepts a discount printed without a minus, and a dash before the price", () => {
    expect(missingFromImage(e("20.00", "-5.00"), "Discount 5.00\nTotal 20.00")?.lines).toEqual([]);
    expect(missingFromImage(e("20.00", "5.00"), "Plan - seats 5.00\nTotal 20.00")?.lines).toEqual([]);
  });
});

it("restates column positions for a wider page", () => {
  expect(scaleAnchors({ total: { x0: 100, y0: 1, x1: 200, y1: 2 } }, 2).total).toEqual({ x0: 200, y0: 2, x1: 400, y1: 4 });
});
