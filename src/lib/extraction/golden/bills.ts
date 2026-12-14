/**
 * Golden corpus: fictional bills in the layouts people really paste, each with the figures a human reads off it.
 * Add an anonymized real bill here whenever extraction gets one wrong, and the test pins the fix. Never commit real names or account numbers.
 */
export interface GoldenBill { name: string; text: string; expect: { vendorName?: string; number?: string; total: string; lines?: number } }

export const GOLDEN: GoldenBill[] = [
  {
    name: "pipe table, EUR",
    text: "Vendor: Northwind Energy\nInvoice number: NW-2041\nInvoice date: 2026-10-03\nDue date: 2026-10-24\n\nElectricity usage | 120 | 0.25 | 30.00\nStanding charge | 1 | 12.50 | 12.50\n\nTotal: 42.50",
    expect: { vendorName: "Northwind Energy", number: "NW-2041", total: "42.50", lines: 2 },
  },
  {
    name: "pipe table with a fee line",
    text: "Vendor: Harbor Telecom\nInvoice number: HT-77\nInvoice date: 2026-09-01\nDue date: 2026-09-15\n\nMobile plan | 1 | 25.00 | 25.00\nPaper bill fee | 1 | 2.50 | 2.50\n\nTotal: 27.50",
    expect: { vendorName: "Harbor Telecom", number: "HT-77", total: "27.50", lines: 2 },
  },
];
