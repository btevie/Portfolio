import { describe, expect, it } from "vitest";
import { salvageTruncated } from "./salvage";
import { parseStoredState } from "./validate-state";
import { createSeedState } from "./seed";

const full = JSON.stringify(createSeedState());
const total = parseStoredState(full)!.state.invoices.length;

describe("salvaging a truncated save", () => {
  it("leaves intact data alone (nothing to repair)", () => { expect(salvageTruncated(full)).toBeNull(); });
  it("recovers the complete records from a save cut off mid-write", () => {
    expect(total).toBeGreaterThan(2);
    const i = full.indexOf('"invoices"');
    const second = full.indexOf('},{"id"', i) ; // end of the first invoice
    const cut = full.slice(0, full.indexOf('},{"id"', second + 5) + 25); // into the third
    const s = salvageTruncated(cut)!;
    expect(s).not.toBeNull();
    expect(s.state.invoices.length).toBe(2);
    expect(s.lost).toContain("recovery");
    expect(parseStoredState(s.json)).not.toBeNull();
  });
  it("cuts inside a string value without keeping the half string", () => {
    const i = full.indexOf('"number":"', full.indexOf('"invoices"'));
    const s = salvageTruncated(full.slice(0, i + 14));
    expect(s).not.toBeNull();
    expect(s!.json).not.toContain(full.slice(i, i + 14));
  });
  it("does not invent data from garbage or from a mismatched bracket", () => {
    expect(salvageTruncated("{not json")).toBeNull();
    expect(salvageTruncated('{"a":[1,2}')).toBeNull();
    expect(salvageTruncated("")).toBeNull();
  });
  it("refuses a truncation that leaves no usable state", () => { expect(salvageTruncated('{"version":1,"invoices":[')).toBeNull(); });
});
