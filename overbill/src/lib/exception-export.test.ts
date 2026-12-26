import { describe, expect, it } from "vitest";
import { exceptionCsv, exceptionPack, exceptionRows, exceptionTotals, EXCEPTION_HEADER, REASON_TEXT } from "./exception-export";
import { verifyManifest } from "./export-pack";
import { buildShortPay } from "./short-pay";
import { bill, stateWith } from "./pro/fixtures";
import { cleanAp } from "./ap/validate";
import type { RecoveryRecord } from "./types";

const rec = (o: Partial<RecoveryRecord> = {}): RecoveryRecord => ({ id: "r1", vendorId: "v-t", vendorName: "Test Vendor BV", title: "T", amount: "100.00", currency: "EUR", status: "disputed", notes: "", createdAt: "2026-11-01", updatedAt: "2026-11-01", events: [], ...o });
const cells = (csv: string) => csv.trim().split("\n").map((l) => l.split(","));

describe("exception-queue export", () => {
  const inv = bill({ id: "b1", number: "INV-9", total: "500.00" });
  const credit = bill({ id: "cn1", number: "CN-1", isCredit: true, total: "40.00" });
  const base = stateWith([inv, credit], { recovery: [rec(), rec({ id: "r2", status: "credit_issued", amount: "60.00", confirmedAmount: "50.00", appliedAmount: "10.00", invoiceId: "b1" }), rec({ id: "r3", status: "recovered", recoveredAmount: "100.00" }), rec({ id: "r4", status: "dismissed" })] });
  const sp = buildShortPay(inv, [{ ref: "CR-77", amount: "40.00" }]);

  it("lists disputes, short-pay offsets and unapplied credits with stable reason codes, and nothing closed", () => {
    if ("error" in sp) throw new Error(sp.error);
    const rows = exceptionRows(base, [sp]);
    expect(rows.map((r) => `${r.type}:${r.code}:${r.reference}`)).toEqual(["disputed:DISPUTE_OPEN:r1", "disputed:DISPUTE_CREDIT_PROMISED:r2", "short_pay_offset:SHORT_PAY_OFFSET:CR-77", "unapplied_credit:CREDIT_UNMATCHED:CN-1"]);
    for (const r of rows) expect(REASON_TEXT[r.code]).toBeTruthy();
  });

  it("writes exact minor units beside the decimal, per row", () => {
    if ("error" in sp) throw new Error(sp.error);
    const rows = cells(exceptionCsv(base, "2026-12-18", { shortPays: [sp] }).csv);
    expect(rows[0]).toEqual(EXCEPTION_HEADER);
    const col = (r: string[], name: string) => r[EXCEPTION_HEADER.indexOf(name)];
    const promised = rows.find((r) => col(r, "reference") === "r2")!;
    expect([col(promised, "amount_minor"), col(promised, "amount"), col(promised, "open_minor"), col(promised, "open")]).toEqual(["5000", "50.00", "4000", "40.00"]); // promised 50.00, 10.00 already applied
    const short = rows.find((r) => col(r, "exception_type") === "short_pay_offset")!;
    expect([col(short, "amount_minor"), col(short, "invoice_total_minor"), col(short, "net_paid_minor"), col(short, "invoice_number")]).toEqual(["4000", "50000", "46000", "INV-9"]);
    const cr = rows.find((r) => col(r, "exception_type") === "unapplied_credit")!;
    expect([col(cr, "amount_minor"), col(cr, "open_minor"), col(cr, "reason_code"), col(cr, "as_of")]).toEqual(["4000", "4000", "CREDIT_UNMATCHED", "2026-12-18"]);
  });

  it("reports a credit larger than the bill as its own open line", () => {
    const small = bill({ id: "s", number: "S-1", total: "30.00" });
    const r = buildShortPay(small, [{ ref: "CR-1", amount: "50.00" }]);
    if ("error" in r) throw new Error(r.error);
    const rows = exceptionRows(stateWith([small]), [r]);
    expect(rows.map((x) => [x.code, x.amountMinor, x.openMinor, x.netPaidMinor])).toEqual([["SHORT_PAY_CREDIT_LEFT", BigInt(2000), BigInt(2000), BigInt(0)], ["SHORT_PAY_OFFSET", BigInt(3000), BigInt(3000), BigInt(0)]]);
  });

  it("uses each currency's own minor unit and never adds currencies together", () => {
    const s = stateWith([], { recovery: [rec({ id: "e", amount: "12.34" }), rec({ id: "e2", amount: "0.66" }), rec({ id: "y", amount: "1500", currency: "JPY" }), rec({ id: "k", amount: "9.995", currency: "KWD" })] });
    const t = exceptionTotals(exceptionRows(s));
    expect(t).toEqual([
      { type: "disputed", currency: "EUR", count: 2, amountMinor: "1300", openMinor: "1300" },
      { type: "disputed", currency: "JPY", count: 1, amountMinor: "1500", openMinor: "1500" },
      { type: "disputed", currency: "KWD", count: 1, amountMinor: "9995", openMinor: "9995" },
    ]);
  });

  it("neutralises spreadsheet formulas and can mask names and numbers", () => {
    const s = stateWith([bill({ id: "b", number: "A-1" })], { recovery: [rec({ vendorName: "=HYPERLINK(\"x\")", invoiceId: "b" })] });
    const raw = exceptionCsv(s, "2026-12-18").csv;
    expect(raw).not.toMatch(/(^|,)"?=HYPERLINK/m);
    const masked = exceptionCsv(stateWith([bill({ id: "b", number: "A-1" })], { recovery: [rec({ vendorName: "Acme", invoiceId: "b", id: "ref-9" })] }), "2026-12-18", { redact: true });
    expect(masked.redacted).toBe(true);
    expect(masked.csv).toContain("********");
  });

  it("is deterministic and its manifest hash verifies the file", async () => {
    const a = await exceptionPack(base, "2026-12-18"), b = await exceptionPack(base, "2026-12-18");
    expect(a.csv).toBe(b.csv);
    expect(a.manifest).toBe(b.manifest);
    expect(await verifyManifest(a.csv, a.manifest)).toBe(true);
    expect(await verifyManifest(a.csv + " ", a.manifest)).toBe(false);
    expect(JSON.parse(a.manifest).totals).toEqual(a.totals);
  });

  it("short-pays kept on file are in the queue without being passed in, and survive a backup restore", () => {
    if ("error" in sp) throw new Error(sp.error);
    const kept = { ...base, ap: { shortPays: { [inv.id]: sp } } };
    expect(exceptionRows(kept).map((r) => r.code)).toContain("SHORT_PAY_OFFSET");
    expect(exceptionRows(kept, [sp]).filter((r) => r.code === "SHORT_PAY_OFFSET")).toHaveLength(1); // passing the same one again adds nothing
    const back = cleanAp(JSON.parse(JSON.stringify(kept.ap)));
    expect(back.ap?.shortPays?.[inv.id]).toEqual(sp);
    expect(cleanAp({ shortPays: { [inv.id]: { ...sp, netPaid: "-5" } } }).dropped).toBe(1);
    expect(cleanAp({ shortPays: { other: sp } }).dropped).toBe(1);
  });

  it("an empty queue is a header and zero rows", () => {
    const out = exceptionCsv(stateWith([]), "2026-12-18");
    expect(out.rows).toBe(0);
    expect(out.csv.trim().split("\n")).toHaveLength(1);
  });
});
