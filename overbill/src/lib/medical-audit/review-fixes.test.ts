/* eslint-disable @typescript-eslint/no-explicit-any -- tests feed deliberately malformed data */
import { expect, it } from "vitest";
import { adjustmentChecks } from "./adjustments";
import { statementLevelMinor } from "./checks";
const eobLine = (o: any) => ({ id: "e1", label: "x", insurerPaidMinor: 0, patientRespMinor: 0, ...o });

it("an undated adjustment and a dated line for one code are not double counted", () => {
  const eob: any = { lines: [eobLine({ code: "99213", serviceDate: "2026-11-01", billedMinor: 10000, allowedMinor: 5000 })], adjustments: [{ id: "a1", code: "99213", amountMinor: 5000 }] };
  const f = adjustmentChecks({ currency: "USD", lines: [], adjustmentsCreditedMinor: 5000 } as any, eob);
  expect(f.filter((x) => x.kind === "partial_writeoff")).toEqual([]);
});
it("write-off shortfalls on different codes add", () => {
  const eob: any = { lines: [], adjustments: [{ id: "a1", code: "A1", amountMinor: 5000 }, { id: "a2", code: "B2", amountMinor: 3000 }] };
  const f = adjustmentChecks({ currency: "USD", lines: [], adjustmentLines: [] } as any, eob);
  expect(f.map((x) => x.amountMinor).sort()).toEqual([3000, 5000]);
  expect(statementLevelMinor(f)).toBe(8000);
});
