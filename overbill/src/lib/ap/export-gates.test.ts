import { describe, expect, it } from "vitest";
import { bill } from "../pro/fixtures";
import { confirmGate, evaluateGates, gateFor, gatedPaymentExport, isNewVendor, MIN_REASON } from "./export-gates";
import type { ExportRow } from "../pay-run-guard";
import type { ApState, Invoice } from "../types";

const known = bill({ id: "past", paymentStatus: "paid", date: "2026-09-01" });
const row = (inv: Invoice, amount: string, hold: ExportRow["hold"] = null): ExportRow => ({ invoice: inv, amount, credit: "0.00", hold });
const confirmAll = (ap: ApState | undefined, items: ReturnType<typeof evaluateGates>, reason = "Approved by finance on call") => items.reduce<ApState | undefined>((a, g) => { const r = confirmGate(a, g, reason, "2026-12-01"); if (!r.ok) throw new Error(r.error); return r.ap; }, ap);

describe("pre-export control gates", () => {
  it("needs no gate for a small bill from a vendor already paid", () => {
    expect(gateFor({ ref: "a", invoice: bill({ id: "a" }), amount: "250.00" }, [known], undefined)).toBeNull();
    const out = gatedPaymentExport([row(bill({ id: "a" }), "250.00")], new Set(), [known], undefined);
    expect(out.ok).toBe(true);
  });

  it("gates a high-value bill at the limit, in exact minor units", () => {
    const inv = bill({ id: "big" });
    expect(gateFor({ ref: "big", invoice: inv, amount: "9999.99" }, [known], undefined)).toBeNull();
    const g = gateFor({ ref: "big", invoice: inv, amount: "10000.00" }, [known], undefined)!;
    expect(g.kinds).toEqual(["high_value"]);
    expect(g.amountMinor).toBe("1000000");
    expect(gateFor({ ref: "big", invoice: inv, amount: "4000.00" }, [known], { gateLimits: { EUR: "4000" } })?.kinds).toEqual(["high_value"]);
  });

  it("reads the limit in the currency's own minor unit (no decimals for yen)", () => {
    const inv = bill({ id: "jp", currency: "JPY" });
    const g = gateFor({ ref: "jp", invoice: inv, amount: "15000" }, [known], undefined)!;
    expect(g.amountMinor).toBe("15000");
    expect(g.kinds).toContain("high_value");
  });

  it("gates a vendor that has never been paid, and not the vendor's own first bill alone being counted as history", () => {
    const first = bill({ id: "first", vendorId: "v-new", vendorName: "Newco" });
    expect(isNewVendor([first, known], "v-new", "first")).toBe(true);
    expect(isNewVendor([first, known], "v-t", "first")).toBe(false);
    expect(isNewVendor([first, bill({ id: "c", vendorId: "v-new", paymentStatus: "paid", isCredit: true })], "v-new", "first")).toBe(true);
    expect(isNewVendor([first, bill({ id: "x", vendorId: "v-new", paymentStatus: "paid", voided: { on: "2026-10-01" } })], "v-new", "first")).toBe(true);
  });

  it("blocks the payment list until each gate has a confirmation with a real reason", () => {
    const inv = bill({ id: "big" });
    const rows = [row(inv, "12000.00")];
    const blocked = gatedPaymentExport(rows, new Set(), [known], undefined);
    expect(blocked.ok).toBe(false);
    const pending = blocked.ok ? [] : blocked.pending;
    expect(pending[0].kinds).toEqual(["high_value"]);
    const short = confirmGate(undefined, pending[0], "ok", "2026-12-01");
    expect(short).toEqual({ ok: false, error: expect.stringContaining(String(MIN_REASON)) });
    const ap = confirmAll(undefined, pending);
    const done = gatedPaymentExport(rows, new Set(), [known], ap);
    expect(done.ok).toBe(true);
    if (!done.ok) return;
    expect(done.csv.split("\n")[1]).toContain("12000.00");
    const log = done.gateLog.split("\n");
    expect(log[0]).toBe("vendor,invoice_number,currency,amount_minor,amount,gates,reason,confirmed_on");
    expect(log[1]).toContain("1200000,12000.00,high_value,Approved by finance on call,2026-12-01");
  });

  it("a confirmation is only for what was confirmed: a different amount asks again", () => {
    const inv = bill({ id: "big" });
    const first = evaluateGates([{ ref: "big", invoice: inv, amount: "12000.00" }], [known], undefined);
    const ap = confirmAll(undefined, first);
    expect(evaluateGates([{ ref: "big", invoice: inv, amount: "12000.00" }], [known], ap)[0].confirmed).toBe(true);
    expect(evaluateGates([{ ref: "big", invoice: inv, amount: "12000.01" }], [known], ap)[0].confirmed).toBe(false);
  });

  it("gates a held bill only when the person ticked it in, and a new hold reason asks again", () => {
    const inv = bill({ id: "held" });
    const hold = { kinds: ["flagged" as const], reasons: ["Duplicate charge"] };
    const rows = [row(inv, "100.00", hold)];
    const left = gatedPaymentExport(rows, new Set(), [known], undefined);
    expect(left.ok && left.blocked).toHaveLength(1);
    expect(left.ok && left.included).toBe(0);
    const forced = gatedPaymentExport(rows, new Set(["held"]), [known], undefined);
    expect(forced.ok).toBe(false);
    const pending = forced.ok ? [] : forced.pending;
    expect(pending[0].kinds).toEqual(["rule_override"]);
    const ap = confirmAll(undefined, pending, "Vendor confirmed the charge by phone");
    const ok = gatedPaymentExport(rows, new Set(["held"]), [known], ap);
    expect(ok.ok && ok.overridden).toBe(1);
    const again = gatedPaymentExport([row(inv, "100.00", { kinds: ["flagged"], reasons: ["Duplicate charge", "Bank details changed"] })], new Set(["held"]), [known], ap);
    expect(again.ok).toBe(false);
  });

  it("combines kinds on one bill and never gates a zero amount", () => {
    const g = gateFor({ ref: "n", invoice: bill({ id: "n", vendorId: "v-new" }), amount: "20000.00", overridden: true }, [], undefined)!;
    expect(g.kinds).toEqual(["high_value", "new_vendor", "rule_override"]);
    expect(gateFor({ ref: "z", invoice: bill({ id: "z", vendorId: "v-new" }), amount: "0.00" }, [], undefined)).toBeNull();
  });

  it("gates a dispute pack on the claimed amount, under its own key", () => {
    const g = gateFor({ ref: "pack:f1", invoice: bill({ id: "b1" }), amount: "30000.00" }, [known], undefined)!;
    expect(g.ref).toBe("pack:f1");
    expect(g.kinds).toEqual(["high_value"]);
    const ap = confirmAll(undefined, [g]);
    expect(gateFor({ ref: "pack:f1", invoice: bill({ id: "b1" }), amount: "30000.00" }, [known], ap)?.confirmed).toBe(true);
    expect(gateFor({ ref: "pack:f2", invoice: bill({ id: "b1" }), amount: "30000.00" }, [known], ap)?.confirmed).toBe(false);
  });
});
