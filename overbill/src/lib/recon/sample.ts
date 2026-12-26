import { D, str2, sum } from "../audit/money";
import type { Invoice, Vendor } from "../types";
import type { RateRule } from "./rate-schedule";
import type { Statement, StatementLine } from "./reconcile";

/**
 * A small, fictional set of bills, a credit note, statements and dated rates that shows every reconciliation check at once.
 * Bills are labelled `source: "demo"`, their ids start with `rsmp-`, and the recon rows start with `sample:`, so one action removes all of it and nothing else.
 */
export const SAMPLE_BILL_PREFIX = "rsmp-";
export const SAMPLE_ROW_PREFIX = "sample:";

type L = [description: string, qty: string, unit: string, kind?: "item" | "fee", stated?: string];
let seq = 0;
function bill(o: { id: string; vendor: Vendor; number: string; date: string; terms?: number; lines: L[]; status?: Invoice["paymentStatus"]; credit?: boolean }): Invoice {
  const lineItems = o.lines.map(([description, quantity, unitPrice, kind = "item", stated], i) => ({ id: `${o.id}-l${i + 1}`, description, quantity, unitPrice, total: stated ?? str2(D(quantity).times(unitPrice)), kind }));
  const items = sum(lineItems.filter((l) => l.kind === "item").map((l) => D(l.total))), fees = sum(lineItems.filter((l) => l.kind === "fee").map((l) => D(l.total)));
  const due = new Date(Date.parse(o.date) + (o.terms ?? 30) * 86_400_000).toISOString().slice(0, 10);
  return { id: o.id, vendorId: o.vendor.id, vendorName: o.vendor.name, number: o.number, date: o.date, dueDate: due, currency: "EUR", lineItems, subtotal: str2(items), discounts: "0.00", fees: str2(fees), taxAmount: "0.00", total: str2(items.plus(fees)),
    paymentStatus: o.status ?? "paid", source: "demo", createdAt: 9_000_000 + seq++, ...(o.credit ? { isCredit: true } : {}) };
}
const vendor = (id: string, name: string, category: Vendor["category"], billing: Vendor["billing"]): Vendor => ({ id: `v-${SAMPLE_BILL_PREFIX}${id}`, name, category, billing, monitoring: { enabled: true, notify: true } });
const rows = (st: string, list: [date: string, ref: string, description: string, amount: string, kind: StatementLine["kind"]][]): StatementLine[] => list.map(([date, ref, description, amount, kind], n) => ({ id: `${st}-l${n + 1}`, date, ref, description, amount, kind }));

export function buildReconSample() {
  seq = 0;
  const kestrel = vendor("kestrel", "Kestrel Print & Pack", "Other", "fixed"), alder = vendor("alder", "Alder Cloud Services", "Cloud usage", "variable"), tideway = vendor("tideway", "Tideway Consulting", "Professional services", "variable");
  const usual = (id: string, number: string, date: string): Invoice => bill({ id, vendor: kestrel, number, date, lines: [["Corrugated boxes", "100", "2.40"], ["Pallet wrap", "10", "6.00"]] });
  const invoices: Invoice[] = [
    // 1. Line against header. Both headers look normal: October's is held there by a credit, November's is only 2% over.
    usual(`${SAMPLE_BILL_PREFIX}kp-1`, "KP-1006", "2026-06-03"), usual(`${SAMPLE_BILL_PREFIX}kp-2`, "KP-1007", "2026-07-03"), usual(`${SAMPLE_BILL_PREFIX}kp-3`, "KP-1008", "2026-08-03"), usual(`${SAMPLE_BILL_PREFIX}kp-4`, "KP-1009", "2026-09-03"),
    bill({ id: `${SAMPLE_BILL_PREFIX}kp-5`, vendor: kestrel, number: "KP-1010", date: "2026-10-05", status: "unpaid", lines: [["Corrugated boxes", "100", "2.60"], ["Pallet wrap", "10", "6.00"], ["Fuel surcharge", "1", "15.00", "fee"], ["Loyalty credit", "1", "-35.00"]] }),
    bill({ id: `${SAMPLE_BILL_PREFIX}kp-6`, vendor: kestrel, number: "KP-1011", date: "2026-11-05", status: "unpaid", lines: [["Corrugated boxes", "100", "2.40"], ["Pallet wrap", "10", "6.00", "item", "66.00"], ["Rounding adjustment", "1", "-6.00"]] }),
    bill({ id: `${SAMPLE_BILL_PREFIX}kp-cn`, vendor: kestrel, number: "CN-KP-77", date: "2026-11-10", credit: true, lines: [["Pallet damage credit", "1", "40.00"]] }),
    // 2. Batches and part payments.
    bill({ id: `${SAMPLE_BILL_PREFIX}ac-1`, vendor: alder, number: "AC-2101", date: "2026-10-02", lines: [["Reserved compute", "1", "480.00"]] }),
    bill({ id: `${SAMPLE_BILL_PREFIX}ac-2`, vendor: alder, number: "AC-2102", date: "2026-10-09", lines: [["Object storage", "1", "215.50"]] }),
    bill({ id: `${SAMPLE_BILL_PREFIX}ac-3`, vendor: alder, number: "AC-2103", date: "2026-10-16", lines: [["Support add-on", "1", "99.99"]] }),
    bill({ id: `${SAMPLE_BILL_PREFIX}ac-4`, vendor: alder, number: "AC-2104", date: "2026-10-23", lines: [["Data transfer", "1", "600.00"]] }),
    bill({ id: `${SAMPLE_BILL_PREFIX}ac-5`, vendor: alder, number: "AC-2105", date: "2026-10-26", lines: [["Backup vault", "1", "120.00"]] }),
    bill({ id: `${SAMPLE_BILL_PREFIX}ac-6`, vendor: alder, number: "AC-2106", date: "2026-10-28", lines: [["Static addresses", "1", "80.00"]] }),
    // 3. Dated rates: 135.00 an hour to 30 June, 120.00 from 1 July. The July bill still uses the old rate.
    bill({ id: `${SAMPLE_BILL_PREFIX}tc-1`, vendor: tideway, number: "TC-0501", date: "2026-05-28", lines: [["Senior consulting (hours)", "10", "135.00"]] }),
    bill({ id: `${SAMPLE_BILL_PREFIX}tc-2`, vendor: tideway, number: "TC-0601", date: "2026-06-28", lines: [["Senior consulting (hours)", "9", "135.00"]] }),
    bill({ id: `${SAMPLE_BILL_PREFIX}tc-3`, vendor: tideway, number: "TC-0701", date: "2026-07-28", lines: [["Senior consulting (hours)", "8", "135.00"]] }),
    bill({ id: `${SAMPLE_BILL_PREFIX}tc-4`, vendor: tideway, number: "TC-0801", date: "2026-08-28", lines: [["Senior consulting (hours)", "9", "120.00"]] }),
  ];
  const statements: Statement[] = [
    { id: `${SAMPLE_ROW_PREFIX}st-kestrel`, vendorId: kestrel.id, label: "Kestrel, November", currency: "EUR", lines: rows("k", [
      ["2026-11-06", "KP-1010", "Invoice KP-1010", "300.00", "charge"], ["2026-11-06", "KP-1011", "Invoice KP-1011", "300.00", "charge"],
      ["2026-11-12", "CN-KP-77", "Credit pallet damage", "35.00", "credit"], ["2026-11-20", "", "Pallet recall handling", "49.00", "charge"]]) },
    { id: `${SAMPLE_ROW_PREFIX}st-alder`, vendorId: alder.id, label: "Alder, October settlement", currency: "EUR", lines: rows("a", [
      ["2026-11-03", "SETTLE-1103", "Batch settlement October", "795.49", "charge"], ["2026-11-05", "", "Instalment 1 of 2", "300.00", "charge"],
      ["2026-11-12", "", "Instalment 2 of 2", "300.00", "charge"], ["2026-11-14", "AC-2105 + AC-2106", "Combined charge", "205.00", "charge"]]) },
  ];
  const rates: RateRule[] = [
    { id: `${SAMPLE_ROW_PREFIX}rate-1`, vendorId: tideway.id, label: "Senior consulting, 2026 H1", match: "senior consulting", unitPrice: "135.00", unit: "hour", currency: "EUR", effectiveFrom: "2026-01-01", effectiveTo: "2026-06-30" },
    { id: `${SAMPLE_ROW_PREFIX}rate-2`, vendorId: tideway.id, label: "Senior consulting, renegotiated", match: "senior consulting", unitPrice: "120.00", unit: "hour", currency: "EUR", effectiveFrom: "2026-07-01" },
  ];
  return { vendors: [kestrel, alder, tideway], invoices, statements, rates };
}
