/* eslint-disable @typescript-eslint/no-explicit-any -- tests feed deliberately malformed data */
import { describe, expect, it } from "vitest";
import { bill, line } from "../pro/fixtures";
import { runRecon } from "./index";
import { parseStatement } from "./reconcile";

describe("recon review fixes", () => {
  it("'Closing costs' is a charge, not the closing balance", () => {
    const r = parseStatement("2026-10-05,INV-1,Closing costs,500.00");
    expect(r.closing).toBeUndefined();
    expect(r.lines).toHaveLength(1);
    expect(r.lines[0].kind).toBe("charge");
  });
  it("'Closing balance' is still the printed balance", () => {
    const r = parseStatement("2026-10-05,INV-1,Hosting,100.00\n2026-10-31,,Closing balance,100.00");
    expect(r.closing).toBe("100.00");
  });
  it("a voided invoice yields no stale, PO or lump-sum findings", () => {
    const inv = bill({ id: "v1", date: "2026-11-10", voided: { on: "2026-11-11" } as any, number: "PO-1234", lineItems: [line("Consulting services PO: PO-1234 2026-01-31", "1", "2000.00", "2000.00")], total: "2000.00" });
    const r = runRecon({ state: { invoices: [inv], recovery: [] } as any, quotes: [], statements: [], holds: [], today: "2026-12-01", pos: [{ number: "PO-1234", validTo: "2026-06-30" }] });
    expect(r.findings.filter((f) => ["stale_service", "expired_po", "vague_lump_sum"].includes(f.kind))).toEqual([]);
  });
});
