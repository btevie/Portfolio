import type { Invoice, InvoiceLineItem, TaxCategory, Vendor } from "./types";

export const TAX_CATEGORIES: { value: TaxCategory; label: string; account: string }[] = [
  { value: "reclaimable_vat", label: "Reclaimable VAT", account: "Expenses: business (VAT reclaimable)" },
  { value: "business", label: "Business expense", account: "Expenses: business" },
  { value: "medical_fsa", label: "Medical / FSA", account: "Expenses: medical / FSA" },
  { value: "personal", label: "Personal", account: "Drawings: personal" },
];

export const isTaxCategory = (v: unknown): v is TaxCategory => TAX_CATEGORIES.some((c) => c.value === v);
export const taxLabel = (v: TaxCategory | undefined) => TAX_CATEGORIES.find((c) => c.value === v)?.label ?? "Uncategorised";

/** The line's own tag, else the vendor's, else medical for a bill marked medical. Never guessed beyond that. */
export const effectiveTax = (inv: Pick<Invoice, "medical">, line: Pick<InvoiceLineItem, "taxCategory"> | undefined, vendor?: Pick<Vendor, "taxCategory">): TaxCategory | undefined =>
  line?.taxCategory ?? vendor?.taxCategory ?? (inv.medical ? "medical_fsa" : undefined);
