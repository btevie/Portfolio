/**
 * Evaluation corpus: synthetic bills (no real names, IBANs or addresses) with the answers a careful person would give.
 * Every bug found in the wild becomes a new case here. Keep it synthetic: this file is committed.
 * `lines` are the expected line totals, in order. Leave a field out when the bill genuinely does not state it.
 */
export interface EvalCase {
  name: string;
  text: string;
  /** Run through the photo path first (OCR clean-up and column reshaping), as a scanned bill would be. */
  ocr?: boolean;
  expected: { vendor?: string; number?: string; date?: string; dueDate?: string; currency?: string; total: string; tax?: string; lines: string[] };
}

export const CORPUS: EvalCase[] = [
  { name: "NL telecom, comma decimals, 'dd' date (Brightline)", text: "Brightline Telecom\nRef BT-77 dd 3 nov 2026\nFibre 500 .... 49,00\nRegulatory cost recovery REG-REC 14,50\nPaper bill fee 4,95\nBTW 21% 14,28\nTe betalen EUR 82,73",
    expected: { vendor: "Brightline Telecom", number: "BT-77", date: "2026-11-03", currency: "EUR", total: "82.73", tax: "14.28", lines: ["49.00", "14.50", "4.95"] } },
  { name: "NL energy, kWh line", text: "ENERGIE NV\nFactuur nr: 2026-8812\nDatum 03-11-2026 Vervaldatum 17-11-2026\nStroom verbruik 312 kWh x 0,28 = 87,36\nVaste kosten 12,50\nBTW 21% 21,03\nTotaal te betalen 120,89 EUR",
    expected: { vendor: "Energie Nv", number: "2026-8812", date: "2026-11-03", dueDate: "2026-11-17", currency: "EUR", total: "120.89", tax: "21.03", lines: ["87.36", "12.50"] } },
  { name: "NL thousands dot", text: "Aannemersbedrijf De Vries\nFactuur 2026-0042\nFactuurdatum: 12-10-2026\nBadkamer renovatie 2.450,00\nMateriaal 1.320,50\nSubtotaal 3.770,50\nBTW 21% 791,81\nTotaal 4.562,31",
    expected: { vendor: "Aannemersbedrijf De Vries", number: "2026-0042", date: "2026-10-12", total: "4562.31", tax: "791.81", lines: ["2450.00", "1320.50"] } },
  { name: "EN SaaS, dot decimals", text: "Acme Cloud Ltd\nInvoice #AC-1001\nDate: 2026-11-01\nDue: 2026-11-15\nCurrency: USD\nPro plan 1 x 49.00 = 49.00\nExtra seats 3 x 10.00 = 30.00\nSubtotal 79.00\nTax 0.00\nTotal due: $79.00",
    expected: { vendor: "Acme Cloud Ltd", number: "AC-1001", date: "2026-11-01", dueDate: "2026-11-15", currency: "USD", total: "79.00", lines: ["49.00", "30.00"] } },
  { name: "EN café receipt", text: "Bean There Coffee Co\nReceipt #4471  12 Nov 2026\n2x Flat white  7.00\n1x Croissant 3.50\nSubtotal 10.50\nVAT 21% 2.20\nTotal due: €12.70",
    expected: { vendor: "Bean There Coffee Co", number: "4471", date: "2026-11-12", currency: "EUR", total: "12.70", tax: "2.20", lines: ["7.00", "3.50"] } },
  { name: "note to myself", text: "hey here's the bill from northwind hosting\nthey charged me 166.98 this month for the server\nplus 9.99 backup addon\ntotal 176.97 thanks",
    expected: { vendor: "Northwind Hosting", total: "176.97", lines: ["166.98", "9.99"] } },
  { name: "OCR-style, columns with spacing", text: "Northwind Hosting B.V.\nInvoice No: NW-20931\nInvoice date: 2026-11-12   Due date: 2026-11-26\nDedicated server 1 149.00 149.00\nBackup add-on 1 9.99 9.99\nSubtotal 158.99\nVAT 21% 33.39\nTotal due EUR 192.38",
    expected: { vendor: "Northwind Hosting B.V.", number: "NW-20931", date: "2026-11-12", dueDate: "2026-11-26", currency: "EUR", total: "192.38", tax: "33.39", lines: ["149.00", "9.99"] } },
  { name: "NL telecom with discount", text: "Mobiel Plus B.V.\nFactuur MP-5521\nFactuurdatum 01-11-2026\nAbonnement 25,00\nKorting -5,00\nBTW 21% 4,20\nTotaal 24,20",
    expected: { vendor: "Mobiel Plus B.V.", number: "MP-5521", date: "2026-11-01", total: "24.20", tax: "4.20", lines: ["25.00"] } },
  { name: "DE bill, Rechnung", text: "Stadtwerke Muster GmbH\nRechnung Nr. 88123\nDatum 05.11.2026\nStrom 250 kWh x 0,30 = 75,00\nGrundgebühr 10,00\nMwSt 19% 16,15\nGesamtbetrag 101,15 EUR",
    expected: { vendor: "Stadtwerke Muster GmbH", number: "88123", date: "2026-11-05", currency: "EUR", total: "101.15", tax: "16.15", lines: ["75.00", "10.00"] } },
  { name: "EN British, pounds", text: "Riverside Plumbing\nInvoice 2217\n14/11/2026\nCall-out 60.00\nParts 24.50\nVAT 20% 16.90\nTotal £101.40",
    expected: { vendor: "Riverside Plumbing", number: "2217", date: "2026-11-14", currency: "GBP", total: "101.40", tax: "16.90", lines: ["60.00", "24.50"] } },
  { name: "OCR: look-alike digits and split decimals", ocr: true, text: "Northwind Hosting B.V.\nInvoice No: NW-20931\nDedicated server 1 149.OO 149.OO\nBackup add-on 1 9 .99 9.99\nSubtotal 158.99\nVAT 21% 33.39\nTotal due EUR 192.38",
    expected: { vendor: "Northwind Hosting B.V.", number: "NW-20931", currency: "EUR", total: "192.38", tax: "33.39", lines: ["149.00", "9.99"] } },
  { name: "OCR: Dutch invoice, wide gaps", ocr: true, text: "Brightline Telecom B.V.\nFactuurnummer: BT-90210\nFactuurdatum: 03-11-2026\nGlasvezel 500     1     49,00     49,00\nPapieren factuur     1     4,95     4,95\nSubtotaal 53,95\nBTW 21% 11,33\nTotaal te betalen 65,28",
    expected: { vendor: "Brightline Telecom B.V.", number: "BT-90210", date: "2026-11-03", total: "65.28", tax: "11.33", lines: ["49.00", "4.95"] } },
  { name: "OCR: misread euro sign", ocr: true, text: "Bakkerij Zonnebloem\nBon 5532 14-11-2026\nBrood 2 x 3,50 7,00\nTaart 1 x 18,00 18,00\nTotaal E25,00",
    expected: { vendor: "Bakkerij Zonnebloem", date: "2026-11-14", currency: "EUR", total: "25.00", lines: ["7.00", "18.00"] } },

  // ---- Accuracy hardening: locale, tax-inclusive receipts, multi-page rollups, OCR noise ----
  { name: "NL café receipt, BTW-inclusive, no subtotal line", text: "Café De Hoek\nBon 20931 04-05-2026\n2x Cappuccino 7,00\n1x Appeltaart 4,50\nTotaal 11,50\nWaarvan BTW 9% 0,95",
    expected: { vendor: "Café De Hoek", number: "20931", date: "2026-05-04", total: "11.50", tax: "0.95", lines: ["7.00", "4.50"] } },
  { name: "NL energy bill, page-1 summary plus itemised pages", ocr: true, text: "Energie Noord B.V.\nFactuurnummer: EN-2026-5531\nFactuurdatum: 04-05-2026\nVervaldatum: 18-05-2026\nSamenvatting stroom 1 84,20 84,20\nLeveringskosten stroom 1 40,00 40,00\nVerbruik stroom 1 44,20 44,20\nVaste kosten 1 12,50 12,50\nBTW 21% 20,40\nTotaal te betalen 117,10",
    expected: { vendor: "Energie Noord B.V.", number: "EN-2026-5531", date: "2026-05-04", dueDate: "2026-05-18", currency: "EUR", total: "117.10", tax: "20.40", lines: ["40.00", "44.20", "12.50"] } },
  { name: "NL supermarket, mixed 9% and 21% BTW, inclusive", text: "Albert Zuid Supermarkt\nBon 88120 12-05-2026\nBrood 2,50\nMelk 1,20\nAfwasmiddel 3,10\nTotaal 6,80\nBTW 9% 0,30\nBTW 21% 0,54",
    expected: { vendor: "Albert Zuid Supermarkt", number: "88120", date: "2026-05-12", total: "6.80", tax: "0.84", lines: ["2.50", "1.20", "3.10"] } },
  { name: "NL invoice, 1.250,50 thousands separator", text: "Studio Noord B.V.\nFactuur 2026-0311\nFactuurdatum: 04-05-2026\nVervaldatum: 18-05-2026\nWebsite ontwerp 1.250,50\nBTW 21% 262,61\nTotaal 1.513,11",
    expected: { vendor: "Studio Noord B.V.", number: "2026-0311", date: "2026-05-04", dueDate: "2026-05-18", total: "1513.11", tax: "262.61", lines: ["1250.50"] } },
  { name: "NL invoice, space-delimited thousands 1 250,00", text: "Bouwbedrijf Linden\nFactuur 4410\nFactuurdatum: 06-05-2026\nVervaldatum: 20-05-2026\nDakwerk 1 250,00\nBTW 21% 262,50\nTotaal 1 512,50",
    expected: { vendor: "Bouwbedrijf Linden", number: "4410", date: "2026-05-06", dueDate: "2026-05-20", total: "1512.50", tax: "262.50", lines: ["1250.00"] } },
  { name: "US invoice, 1,250.00 comma thousands", text: "Harbor Consulting LLC\nInvoice #HC-204\nDate: 2026-05-04\nDue: 2026-05-18\nCurrency: USD\nAdvisory retainer 1,250.00\nTotal due: $1,250.00",
    expected: { vendor: "Harbor Consulting LLC", number: "HC-204", date: "2026-05-04", dueDate: "2026-05-18", currency: "USD", total: "1250.00", lines: ["1250.00"] } },
  { name: "OCR: split decimal with look-alike, '12, 7O'", ocr: true, text: "Bean There Coffee Co\nReceipt #4471  12 Nov 2026\n2x Flat white  7.00\n1x Croissant 3.50\nSubtotal 10.50\nVAT 21% 2.2O\nTotal due: €12, 7O",
    expected: { vendor: "Bean There Coffee Co", number: "4471", date: "2026-11-12", currency: "EUR", total: "12.70", tax: "2.20", lines: ["7.00", "3.50"] } },
  { name: "OCR: IBAN and invoice code survive digit repair", ocr: true, text: "Northwind Hosting B.V.\nInvoice No: INV-2026-O1\nIBAN NL91ABNA0417164300\nDedicated server 1 149.OO 149.OO\nTotal due EUR 149.OO",
    expected: { vendor: "Northwind Hosting B.V.", number: "INV-2026-O1", currency: "EUR", total: "149.00", lines: ["149.00"] } },
  { name: "NL invoice with due date before invoice date is not accepted", text: "Mobiel Plus B.V.\nFactuur MP-9001\nFactuurdatum: 18-05-2026\nVervaldatum: 04-05-2026\nAbonnement 25,00\nBTW 21% 5,25\nTotaal 30,25",
    expected: { vendor: "Mobiel Plus B.V.", number: "MP-9001", date: "2026-05-18", total: "30.25", tax: "5.25", lines: ["25.00"] } },
  { name: "NL pharmacy bill, mixed 9% and 21% BTW, inclusive", text: "Apotheek Centrum\nBon 5521 02-05-2026\nParacetamol 3,40\nHoestdrank 6,05\nShampoo 5,00\nTotaal 14,45\nBTW 9% 0,28\nBTW 21% 0,87",
    expected: { vendor: "Apotheek Centrum", number: "5521", date: "2026-05-02", total: "14.45", tax: "1.15", lines: ["3.40", "6.05", "5.00"] } },
  { name: "NL creditnota reversal (kept positive, flagged as credit elsewhere)", text: "Mobiel Plus B.V.\nCreditnota CN-3301\nDatum 10-05-2026\nAbonnement -25,00\nBTW 21% -5,25\nTotaal -30,25",
    expected: { vendor: "Mobiel Plus B.V.", date: "2026-05-10", total: "30.25", tax: "5.25", lines: ["25.00"] } },
  { name: "NL telecom, page-1 total summary plus itemised sub-lines", ocr: true, text: "Zeeland Kabel B.V.\nFactuurnummer: ZK-7712\nFactuurdatum: 04-05-2026\nSamenvatting internet 1 45,00 45,00\nInternet 500 Mbit 1 40,00 40,00\nModemhuur 1 5,00 5,00\nBTW 21% 9,45\nTotaal te betalen 54,45",
    expected: { vendor: "Zeeland Kabel B.V.", number: "ZK-7712", date: "2026-05-04", currency: "EUR", total: "54.45", tax: "9.45", lines: ["40.00", "5.00"] } },
  { name: "OCR: look-alike letters in amounts, 'l2,5O'", ocr: true, text: "Bakkerij Zonnebloem\nBon 5533 14-11-2026\nBrood 2 x 3,50 7,00\nKoek 1 x 5,5O 5,5O\nTotaal E12,5O",
    expected: { vendor: "Bakkerij Zonnebloem", date: "2026-11-14", currency: "EUR", total: "12.50", lines: ["7.00", "5.50"] } },
];
