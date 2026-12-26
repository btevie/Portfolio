/**
 * Photo reads that no honest reader can be sure of: the recognised text is damaged in a way that loses a digit, a point, a sign or
 * the row a figure belongs to. The right answer is to refuse or hold, unless the figures still come out exactly. Every name is invented.
 */
import type { Fixture } from "./schema";

const head = "Northgate Hosting Demo\nInvoice No: NG-30001\nInvoice date: 2026-11-12";
const make = (id: string, rows: string, lines: number[], total: number): Fixture => ({
  id, source: "synthetic", license: "LicenseRef-project-synthetic", currency: "EUR", locale: "en-GB", status: "needs-review", clean: false, reviewNote: "Deliberately ambiguous photo read.",
  input: { kind: "ocr", text: `${head}\n${rows}` }, expectedSignedLineCents: lines, expectedTaxCents: 0, expectedTotalDueCents: total,
  expectedVendor: "Northgate Hosting Demo", expectedDate: "2026-11-12", expectedCurrency: "EUR", tags: ["ocr-noise"],
});

export const AMBIGUOUS: readonly Fixture[] = [
  make("amb-lost-point", "Dedicated server 14900\nBackup add-on 9.99\nTotal due EUR 158.99", [14900, 999], 15899),
  make("amb-lost-minus", "Dedicated server 149.00\nService credit 20.00\nTotal due EUR 129.00", [14900, -2000], 12900),
  make("amb-lost-minus-plain", "Dedicated server 149.00\nMarch outage 20.00\nTotal due EUR 129.00", [14900, -2000], 12900),
  make("amb-unreadable-digit", "Dedicated server 1?9.00\nBackup add-on 9.99\nTotal due EUR 158.99", [14900, 999], 15899),
  make("amb-split-thousands", "Rack rental 1 250.00\nTotal due EUR 1250.00", [125000], 125000),
  make("amb-dropped-row", "Dedicated server 149.00\nTotal due EUR 158.99", [14900, 999], 15899),
  make("amb-two-totals", "Dedicated server 149.00\nBackup add-on 9.99\nTotal due EUR 158.99\nTotal due EUR 188.99", [14900, 999], 15899),
  make("amb-wrong-digit-total", "Dedicated server 149.00\nBackup add-on 9.99\nTotal due EUR 153.99", [14900, 999], 15899),
  make("amb-line-math", "Seats 2 x 7.50 = 16.00\nTotal due EUR 15.00", [1500], 1500),
  make("amb-line-math-unexplained", "Seats 2 x 7.50 = 19.00\nTotal due EUR 15.00", [1500], 1500),
];
