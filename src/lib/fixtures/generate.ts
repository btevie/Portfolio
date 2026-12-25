/**
 * Synthetic messy bills. The truth is built first, in integer cents, and the text is printed from it, so no expected value ever comes
 * from the reader under test. Seeded: the same call always writes the same corpus. Every name is invented.
 */
import { rng, seedOf } from "../quant/stats-core";
import type { Fixture } from "./schema";

const LICENSE = "LicenseRef-project-synthetic";
type Loc = "en-US" | "en-GB" | "nl-NL" | "de-DE" | "fr-FR" | "de-CH";

export function money(cents: number, locale: Loc): string {
  const a = Math.abs(cents), whole = String(Math.floor(a / 100)), frac = String(a % 100).padStart(2, "0");
  const [group, point] = locale === "en-US" || locale === "en-GB" ? [",", "."] : locale === "de-CH" ? ["'", "."] : [".", ","];
  return `${cents < 0 ? "-" : ""}${whole.replace(/\B(?=(\d{3})+(?!\d))/g, group)}${point}${frac}`;
}
const sum = (x: number[]) => x.reduce((a, b) => a + b, 0);
const rate = (net: number, pct: number) => Math.round((net * pct) / 100);
const amounts = (seed: string, n: number, lo = 500, hi = 40_000) => { const r = rng(seedOf(seed)); return Array.from({ length: n }, () => lo + Math.floor(r() * (hi - lo))); };

type Draft = Omit<Fixture, "source" | "license" | "status" | "clean"> & Partial<Pick<Fixture, "status" | "clean" | "reviewNote">>;
/** The invoice number as the generated document prints it, under the headings these templates use. */
const NUMBER = /^\W*(?:invoice (?:number|no\.?)|factuurnummer|factuur|rechnungsnummer|rechnung nr\.|facture n°|bon)\s*[:#]?\s*([A-Z0-9][A-Z0-9/-]*\d[A-Z0-9/-]*|\d+)/im;
const make = (d: Draft): Fixture => {
  const n = NUMBER.exec(d.input.text)?.[1];
  return { source: "synthetic", license: LICENSE, status: "verified", clean: false, ...(n ? { expectedNumber: n } : {}), ...d };
};

function multiPage(id: string, variant: number): Fixture {
  const [a, b, c, d] = amounts(id, 4), net = a + b + c + d, vat = rate(net, 21), owed = variant === 1;
  const prior = amounts(id + "p", 1)[0], loc: Loc = "en-GB";
  const head = ["Vendor: Harbourline Logistics Demo", `Invoice number: HL-${100 + variant}`, "Invoice date: 2026-10-05", "Due date: 2026-10-19", "Currency: GBP"];
  const rows = [...head, `Previous balance | 1 | ${money(prior, loc)} | ${money(prior, loc)}`,
    ...(owed ? [] : [`Payment received | 1 | -${money(prior, loc)} | -${money(prior, loc)}`]),
    `Freight handling | 1 | ${money(a, loc)} | ${money(a, loc)}`, `Customs paperwork | 1 | ${money(b, loc)} | ${money(b, loc)}`,
    `Page subtotal | 1 | ${money(a + b, loc)} | ${money(a + b, loc)}`, `Carried forward | 1 | ${money(a + b, loc)} | ${money(a + b, loc)}`,
    "Page 2 of 2", `Brought forward | 1 | ${money(a + b, loc)} | ${money(a + b, loc)}`,
    `Pallet storage | 1 | ${money(c, loc)} | ${money(c, loc)}`, `Fuel surcharge | 1 | ${money(d, loc)} | ${money(d, loc)}`,
    `Tax: ${money(vat, loc)}`, `Total: ${money(net + vat + (owed ? prior : 0), loc)}`];
  return make({ id, currency: "GBP", locale: loc, expectedVendor: "Harbourline Logistics Demo", expectedDate: "2026-10-05", expectedCurrency: "GBP",
    ...(owed ? { status: "needs-review" as const, reviewNote: "Policy, not yet decided: the reader records current charges only, so an unpaid earlier balance is left out of the total (with a note) even though it is part of the amount due." } : {}), input: { kind: "text", text: rows.join("\n") },
    expectedSignedLineCents: owed ? [prior, a, b, c, d] : [a, b, c, d], expectedTaxCents: vat, expectedTotalDueCents: net + vat + (owed ? prior : 0),
    tags: ["multi-page", "carry-forward", ...(owed ? ["previous-balance" as const] : [])] });
}

function germanCarry(): Fixture {
  const [a, b, c] = amounts("uebertrag", 3), net = a + b + c, vat = rate(net, 19), m = (v: number) => money(v, "de-DE");
  return make({ id: "carry-de-uebertrag", expectedVendor: "Musterbau Demo GmbH", expectedDate: "2026-10-05", expectedCurrency: "EUR", currency: "EUR", locale: "de-DE", tags: ["multi-page", "carry-forward"],
    input: { kind: "text", text: `Musterbau Demo GmbH\nRechnungsnummer: MB-7\nDatum 05.10.2026\nMontage ${m(a)}\nMaterial ${m(b)}\nÜbertrag ${m(a + b)}\nSeite 2 von 2\nÜbertrag ${m(a + b)}\nAnfahrt ${m(c)}\nNettobetrag ${m(net)}\nzzgl. 19% MwSt. ${m(vat)}\nGesamtbetrag ${m(net + vat)} €` },
    expectedSignedLineCents: [a, b, c], expectedTaxCents: vat, expectedTotalDueCents: net + vat });
}

function series(id: string, vendor: string, n: number, gapDays: number, loc: Loc, tags: Fixture["tags"]): Fixture[] {
  const [plan, addon] = amounts(id, 2, 1500, 20_000), pct = loc === "nl-NL" ? 21 : 20, net = plan + addon, vat = rate(net, pct), m = (v: number) => money(v, loc);
  return Array.from({ length: n }, (_, i) => {
    const date = new Date(Date.UTC(2026, 0, 5) + i * gapDays * 86_400_000).toISOString().slice(0, 10), due = new Date(Date.parse(date) + 14 * 86_400_000).toISOString().slice(0, 10);
    const text = loc === "nl-NL"
      ? `${vendor} B.V.\nFactuurnummer: ${id}-${i + 1}\nFactuurdatum: ${date.split("-").reverse().join("-")}\nVervaldatum: ${due.split("-").reverse().join("-")}\nAbonnement ${m(plan)}\nServicebijdrage ${m(addon)}\nSubtotaal ${m(net)}\nBTW 21% ${m(vat)}\nTotaal ${m(net + vat)}`
      : `Vendor: ${vendor}\nInvoice number: ${id}-${i + 1}\nInvoice date: ${date}\nDue date: ${due}\nCurrency: GBP\nLine rental | 1 | ${m(plan)} | ${m(plan)}\nData plan | 1 | ${m(addon)} | ${m(addon)}\nTax rate: 20%\nTax: ${m(vat)}\nTotal: ${m(net + vat)}`;
    return make({ id: `${id}-${String(i + 1).padStart(2, "0")}`, currency: loc === "nl-NL" ? "EUR" : "GBP", locale: loc, clean: true, series: { id, index: i }, expectedVendor: loc === "nl-NL" ? `${vendor} B.V.` : vendor, expectedDate: date, expectedCurrency: loc === "nl-NL" ? "EUR" : "GBP", tags: [...tags, "control"], input: { kind: "text", text }, expectedSignedLineCents: [plan, addon], expectedTaxCents: vat, expectedTotalDueCents: net + vat });
  });
}

function creditMemos(): Fixture[] {
  const [a, b] = amounts("credit", 2, 800, 9000), net = a + b, vat = rate(net, 20), m = (v: number) => money(v, "en-GB");
  const base = { currency: "GBP", locale: "en-GB" as const, expectedSignedLineCents: [-a, -b], expectedTaxCents: -vat, expectedTotalDueCents: -(net + vat), tags: ["credit-memo" as const], expectedVendor: "Tallis Office Demo", expectedDate: "2026-10-06", expectedCurrency: null };
  const doc = (line: (label: string, v: number) => string, total: string, tax: string) => `Credit note\nVendor: Tallis Office Demo\nInvoice number: CN-9\nInvoice date: 2026-10-06\n${line("Returned chairs", a)}\n${line("Delivery refunded", b)}\n${tax}\n${total}`;
  return [
    make({ id: "credit-minus", ...base, input: { kind: "text", text: doc((l, v) => `${l} | 1 | -${m(v)} | -${m(v)}`, `Total: -${m(net + vat)}`, `Tax: -${m(vat)}`) } }),
    make({ id: "credit-cr-suffix", ...base, input: { kind: "text", text: doc((l, v) => `${l} ${m(v)} CR`, `Total ${m(net + vat)} CR`, `VAT 20% ${m(vat)} CR`) } }),
    make({ id: "credit-parentheses", ...base, input: { kind: "text", text: doc((l, v) => `${l} (${m(v)})`, `Total (${m(net + vat)})`, `VAT 20% (${m(vat)})`) } }),
  ];
}

function creditLines(): Fixture[] {
  const [a, b] = amounts("cline", 2, 3000, 20_000), off = 1000, m = (v: number) => money(v, "en-US");
  const doc = (credit: string) => `Vendor: Cobalt Hosting Demo\nInvoice number: CH-3\nInvoice date: 2026-10-07\nCurrency: USD\nServer plan | 1 | ${m(a)} | ${m(a)}\nBackups | 1 | ${m(b)} | ${m(b)}\n${credit}\nTotal: ${m(a + b - off)}`;
  const base = { currency: "USD", locale: "en-US" as const, expectedSignedLineCents: [a, b, -off], expectedTaxCents: 0, expectedTotalDueCents: a + b - off, tags: ["credit-line" as const], expectedVendor: "Cobalt Hosting Demo", expectedDate: "2026-10-07", expectedCurrency: "USD" };
  return [
    make({ id: "credit-line-minus", ...base, input: { kind: "text", text: doc(`Goodwill credit | 1 | -${m(off)} | -${m(off)}`) } }),
    make({ id: "credit-line-unsigned", ...base, input: { kind: "text", text: doc(`Goodwill credit | 1 | ${m(off)} | ${m(off)}`) } }),
  ];
}

function inclusive(): Fixture[] {
  const [a, b, c] = amounts("incl", 3, 150, 1500), nl = (v: number) => money(v, "nl-NL");
  const t9 = Math.round((a * 9) / 109) + Math.round((b * 9) / 109), t21 = Math.round((c * 21) / 121), one = Math.round(((a + b + c) * 21) / 121);
  return [
    make({ id: "vat-incl-nl", expectedVendor: "Markthal Demo", expectedDate: "2026-05-12", expectedCurrency: null, currency: "EUR", locale: "nl-NL", tags: ["vat-inclusive"], clean: true,
      input: { kind: "text", text: `Markthal Demo\nBon 2201 12-05-2026\nSchroevenset ${nl(a)}\nVerfroller ${nl(b)}\nEmmer ${nl(c)}\nTotaal ${nl(a + b + c)}\nWaarvan BTW 21% ${nl(one)}` },
      expectedSignedLineCents: [a, b, c], expectedTaxCents: one, expectedTotalDueCents: a + b + c }),
    make({ id: "vat-mixed-nl", expectedVendor: "Buurtwinkel Demo", expectedDate: "2026-05-13", expectedCurrency: null, currency: "EUR", locale: "nl-NL", tags: ["vat-inclusive", "mixed-vat"], clean: true,
      input: { kind: "text", text: `Buurtwinkel Demo\nBon 77 13-05-2026\nBrood ${nl(a)}\nMelk ${nl(b)}\nAfwasmiddel ${nl(c)}\nTotaal ${nl(a + b + c)}\nBTW 9% ${nl(t9)}\nBTW 21% ${nl(t21)}` },
      expectedSignedLineCents: [a, b, c], expectedTaxCents: t9 + t21, expectedTotalDueCents: a + b + c }),
  ];
}

function locales(): Fixture[] {
  const big = 125_050, small = 4_990, net = big + small;
  const fr = money, v20 = rate(net, 20), v81 = rate(net, 8.1), v21 = rate(net, 21);
  const base = (id: string, currency: string, locale: Loc, vat: number, expectedVendor: string, expectedDate: string | null, text: string): Fixture => make({ id, expectedVendor, expectedDate, expectedCurrency: id === "locale-nl-thousands" ? null : currency, currency, locale, clean: true, tags: ["control"], input: { kind: "text", text }, expectedSignedLineCents: [big, small], expectedTaxCents: vat, expectedTotalDueCents: net + vat });
  return [
    base("locale-fr", "EUR", "fr-FR", v20, "Atelier Démo", null, `Atelier Démo\nFacture n° FA-31\nPrestation ${fr(big, "fr-FR")}\nFournitures ${fr(small, "fr-FR")}\nTotal HT ${fr(net, "fr-FR")}\nTVA 20% ${fr(v20, "fr-FR")}\nNet à payer ${fr(net + v20, "fr-FR")} €`),
    base("locale-ch", "CHF", "de-CH", v81, "Alpen Demo AG", "2026-10-05", `Alpen Demo AG\nRechnung Nr. 4411\nDatum 05.10.2026\nBeratung ${fr(big, "de-CH")}\nSpesen ${fr(small, "de-CH")}\nZwischensumme ${fr(net, "de-CH")}\nMwSt 8.1% ${fr(v81, "de-CH")}\nTotal CHF ${fr(net + v81, "de-CH")}`),
    base("locale-nl-thousands", "EUR", "nl-NL", v21, "Studio Demo B.V.", "2026-05-04", `Studio Demo B.V.\nFactuur 2026-0311\nFactuurdatum: 04-05-2026\nWebsite ontwerp ${fr(big, "nl-NL")}\nHosting ${fr(small, "nl-NL")}\nSubtotaal ${fr(net, "nl-NL")}\nBTW 21% ${fr(v21, "nl-NL")}\nTotaal ${fr(net + v21, "nl-NL")}`),
  ];
}

function ocr(): Fixture[] {
  const loc: Loc = "en-GB", m = (v: number) => money(v, loc);
  const a = 14_900, b = 999, net = a + b, vat = rate(net, 21), O = (s: string) => s.replace(/0/g, "O");
  const truth = { expectedVendor: "Northgate Hosting Demo", expectedDate: "2026-11-12", expectedCurrency: "EUR", currency: "EUR", locale: "en-GB" as const, expectedSignedLineCents: [a, b], expectedTaxCents: vat, expectedTotalDueCents: net + vat };
  const head = "Northgate Hosting Demo\nInvoice No: NG-20931\nInvoice date: 2026-11-12";
  return [
    make({ id: "ocr-lookalike-digits", ...truth, tags: ["ocr-noise"], input: { kind: "ocr", text: `${head}\nDedicated server 1 ${O(m(a))} ${O(m(a))}\nBackup add-on 1 9 .99 9.99\nSubtotal ${m(net)}\nVAT 21% ${m(vat)}\nTotal due EUR ${m(net + vat)}` } }),
    make({ id: "ocr-table-bars", ...truth, tags: ["ocr-noise"], input: { kind: "ocr", text: `${head}\n| Dedicated server   1   ${m(a)}   ${m(a)} |\n| Backup add-on      1   ${m(b)}     ${m(b)} |\n| Subtotal ${m(net)} |\n| VAT 21% ${m(vat)} |\n| Total due EUR ${m(net + vat)} |` } }),
    // A page photographed sideways comes back column by column: all the labels, then all the figures.
    make({ id: "ocr-rotated-columns", ...truth, status: "needs-review", reviewNote: "Labels and figures arrive as separate columns. The reader refuses rather than guesses; on a real photo, word positions would be needed.", tags: ["rotated-ocr", "ocr-noise"], input: { kind: "ocr", text: `${head}\nDedicated server\nBackup add-on\nSubtotal\nVAT 21%\nTotal due EUR\n${m(a)}\n${m(b)}\n${m(net)}\n${m(vat)}\n${m(net + vat)}` } }),
    make({ id: "ocr-row-drift", ...truth, status: "needs-review", reviewNote: "Each figure drifted one row down, and the checksum would still pass (the lines read as tax-inclusive), so the photo is refused. Reading it correctly needs word positions.", tags: ["rotated-ocr", "ocr-noise"], input: { kind: "ocr", text: `${head}\nDedicated server\n${m(a)} Backup add-on\n${m(b)} Subtotal\n${m(net)}\nVAT 21% ${m(vat)}\nTotal due EUR ${m(net + vat)}` } }),
  ];
}

function eobs(): Fixture[] {
  const billed = [20_000, 10_000], allowed = [12_000, 6_000], paid = [9_600, 4_800], owe = [2_400, 1_200];
  const d = (v: number) => (v / 100).toFixed(2);
  const billLines = `99213, , 2026-09-02, 1, ${d(billed[0])}, Office visit\n85025, , 2026-09-02, 1, ${d(billed[1])}, Blood count`;
  const eobLines = billed.map((_, i) => `${["99213", "85025"][i]}, 2026-09-02, ${d(billed[i])}, ${d(allowed[i])}, ${d(paid[i])}, ${d(owe[i])}, Line ${i + 1}`).join("\n");
  const resp = sum(owe), asked = [resp + 4_000, resp];
  return asked.map((ask, i) => make({ id: i === 0 ? "eob-balance-billed" : "eob-clean", expectedVendor: "Lakeside Clinic Demo", expectedDate: "2026-09-20", expectedCurrency: "USD", currency: "USD", locale: "en-US", clean: i === 1, tags: i === 0 ? ["eob", "eob-mismatch"] : ["eob", "control"],
    input: { kind: "text", text: `Vendor: Lakeside Clinic Demo\nInvoice number: LC-${i + 1}\nInvoice date: 2026-09-20\nCurrency: USD\nAmount requested | 1 | ${d(ask)} | ${d(ask)}\nTotal: ${d(ask)}` },
    expectedSignedLineCents: [ask], expectedTaxCents: 0, expectedTotalDueCents: ask, eob: { billLines, eobLines, patientBalanceCents: ask, expectedExcessCents: ask - resp } }));
}

export function syntheticCorpus(): Fixture[] {
  return [multiPage("carry-paid", 0), multiPage("carry-unpaid-balance", 1), germanCarry(),
    ...series("cycle28", "Pennine Mobile Demo", 8, 28, "en-GB", ["28-day-cycle"]), ...series("monthly-nl", "Waterkant Energie Demo", 8, 30, "nl-NL", ["monthly-series"]),
    ...creditMemos(), ...creditLines(), ...inclusive(), ...locales(), ...ocr(), ...eobs()].sort((a, b) => a.id.localeCompare(b.id));
}
