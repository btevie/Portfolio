import { safeCsvRow } from "./csv-safe";
import { filterInvoices, type ExportFilter } from "./filtered-export";
import { matcher, maskText, privateTerms } from "./redact";
import type { AppState } from "./types";

/**
 * Bills in the column layout of the common accounting packages, so what Overbill has checked can go straight into the books. One row per
 * bill line. Credit notes are left out (they are not bills to book). The account and tax code belong to the person's own chart of accounts, so
 * they are typed in and never guessed. Dates follow each package's own template; the import preview in the package shows them before anything is saved.
 */
export type AccountingFormat = "xero" | "quickbooks";
export interface AccountingOptions { format: AccountingFormat; /** The expense account (name or code) the lines are booked to. */ account: string; /** The tax code or rate name to put on lines that have a tax rate. */ taxCode?: string }

const XERO_HEAD = ["*ContactName", "EmailAddress", "POAddressLine1", "POAddressLine2", "POAddressLine3", "POAddressLine4", "POCity", "PORegion", "POPostalCode", "POCountry", "*InvoiceNumber", "Reference", "*InvoiceDate", "*DueDate", "InventoryItemCode", "*Description", "*Quantity", "*UnitAmount", "*AccountCode", "*TaxType", "TaxAmount", "TrackingName1", "TrackingOption1", "TrackingName2", "TrackingOption2", "Currency", "BrandingTheme"] as const;
const QBO_HEAD = ["Bill No.", "Supplier", "Bill Date", "Due Date", "Terms", "Location", "Memo", "Account", "Line Description", "Line Amount", "Line Tax Code", "Line Tax Amount", "Currency"] as const;

const dmy = (iso: string) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso); return m ? `${m[3]}/${m[2]}/${m[1]}` : iso; };
const mdy = (iso: string) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso); return m ? `${m[2]}/${m[3]}/${m[1]}` : iso; };

export function accountingCsv(s: AppState, f: ExportFilter, o: AccountingOptions): { text: string; rows: number; invoices: number; skippedCredits: number; mixedTax: boolean } {
  const { invoices } = filterInvoices(s, f);
  const res = matcher(privateTerms(s));
  const hide = (v: string) => (f.redact ? maskText(v, res) : v);
  const bills = invoices.filter((i) => !i.isCredit);
  const lines: string[] = [safeCsvRow([...(o.format === "xero" ? XERO_HEAD : QBO_HEAD)])];
  let rows = 0;
  // Accounting packages merge rows that share a bill number, so every bill gets its own.
  const used = new Set<string>();
  const numberFor = (n: string, index: number) => {
    const base = f.redact ? `HIDDEN-${index + 1}` : n || `NO-NUMBER-${index + 1}`;
    let id = base;
    for (let k = 2; used.has(id); k++) id = `${base} (${k})`;
    used.add(id);
    return id;
  };
  // One typed tax code cannot describe two different rates: leave it blank then, to be set in the import preview.
  const mixedTax = new Set(bills.flatMap((i) => i.lineItems.map((l) => Number(l.taxRate ?? 0))).filter((r) => r > 0)).size > 1;
  for (const [index, i] of bills.entries()) {
    const number = numberFor(i.number, index);
    // A bill with no readable lines is booked as one line for its total, so the books still agree with the bill.
    const items = i.lineItems.length ? i.lineItems.map((l) => ({ d: l.description, q: l.quantity, u: l.unitPrice, t: l.total, rate: l.taxRate })) : [{ d: "Invoice total", q: "1", u: i.total, t: i.total, rate: undefined }];
    for (const l of items) {
      rows++;
      const tax = l.rate && Number(l.rate) > 0 && !mixedTax ? (o.taxCode ?? "") : "";
      if (o.format === "xero") {
        lines.push(safeCsvRow([hide(i.vendorName), "", "", "", "", "", "", "", "", "", number, "", dmy(i.date), dmy(i.dueDate), "", hide(l.d), l.q, l.u, o.account, tax, "", "", "", "", "", i.currency, ""]));
      } else {
        lines.push(safeCsvRow([number, hide(i.vendorName), mdy(i.date), mdy(i.dueDate), "", "", "", o.account, hide(l.d), l.t, tax, "", i.currency]));
      }
    }
  }
  return { text: lines.join("\n") + "\n", rows, invoices: bills.length, skippedCredits: invoices.length - bills.length, mixedTax };
}
