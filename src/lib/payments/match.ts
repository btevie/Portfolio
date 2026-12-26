import { asciiDigits, findRole, rolesOf } from "./statement-lexicon";
import { D, Decimal } from "../audit/money";
import { normalizeInvoiceNumber, normalizeVendor, parseISO } from "../audit/normalize";
import { stripDescriptor, vendorAliasKeys } from "../audit/descriptor";
import type { Invoice } from "../types";
import { isSimulated } from "../evidence";
import type { StatementColumns } from "./presets";

export interface BankTx { date: string; description: string; amount: string; line: number; currency?: string }
/** How much the evidence supports a match. Even "strong" is a suggestion for the user to check, never a confirmed duplicate. */
export type MatchStrength = "strong" | "medium" | "weak";
export const STRENGTH_LABEL: Record<MatchStrength, string> = { strong: "Strong match", medium: "Possible match", weak: "Weak match" };

export interface DuplicatePayment {
  /** Stable for the same transactions, so a dismissal survives re-reading the same file. */
  id: string;
  strength: MatchStrength;
  /** Plain-language evidence behind the flag, one fact per line. */
  reasons: string[];
  kind: "same-invoice" | "repeat-charge";
  vendorName: string;
  invoice?: Invoice;
  txs: BankTx[];
  /** Money paid more than once: (payments − 1) × amount. */
  refundable: Decimal;
  why: string;
  /** Same-vendor, same-currency invoices the user could link instead (empty for repeat charges). */
  alternatives?: Invoice[];
  /** How many of the payments the invoices on file already explain (1 for a single invoice). */
  covered?: number;
}

function splitRows(text: string, delimiter: string): string[][] {
  const out: string[][] = []; let row: string[] = []; let cell = ""; let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; }
    else if (c === '"') q = true;
    else if (c === delimiter) { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; row.push(cell); out.push(row); row = []; cell = ""; }
    else cell += c;
  }
  row.push(cell); out.push(row);
  return out.filter((r) => r.some((c) => c.trim()));
}

/** "1.234,56", "1,234.56", "(12.50)", "-12.50", "€12.50" -> signed number string, or null. */
export function toAmount(raw: string | undefined): string | null {
  if (!raw) return null;
  let s = asciiDigits(raw).trim().replace(/[€$£¥₹₩₺₽₪₫₴₱฿₸₦₡₲₭៛৳﷼]|\b[A-Za-z]{3}\b|(?<![\p{L}])(?:kr|zł|zl|Kč|Ft|lei|Ks)(?![\p{L}])\.?/gu, "").replace(/[\s\u00a0\u202f'’]/g, "").replace(/٫/g, ".").replace(/٬/g, ",");
  if (!s) return null;
  let neg = false;
  if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1); }
  if (s.startsWith("-") || s.startsWith("−")) { neg = !neg; s = s.slice(1); } else if (s.endsWith("-")) { neg = !neg; s = s.slice(0, -1); }
  const comma = s.lastIndexOf(","), dot = s.lastIndexOf(".");
  if (comma >= 0 && dot >= 0) s = comma > dot ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  else if (comma >= 0) s = /^\d{1,3}(,\d{3})+$/.test(s) ? s.replace(/,/g, "") : s.replace(",", ".");
  if (!/^\d{1,12}(\.\d{1,6})?$/.test(s)) return null;
  return `${neg ? "-" : ""}${s}`;
}

// Three-letter starts of the month names in the languages banks write them in. Where two months share a start in one language the first wins, which is why the full word is also tried.
const MONTH_NUM: Record<string, number> = { jan: 1, ene: 1, gen: 1, feb: 2, fev: 2, mar: 3, mrt: 3, apr: 4, abr: 4, avr: 4, may: 5, mai: 5, mei: 5, mag: 5, maj: 5, jun: 6, giu: 6, jul: 7, lug: 7, aug: 8, ago: 8, agu: 8, aou: 8, sep: 9, set: 9, oct: 10, okt: 10, out: 10, ott: 10, nov: 11, dec: 12, dez: 12, dic: 12, des: 12 };

/** Buddhist Era years (Thai statements write 2569 for 2026) and Minguo years are shown as the Gregorian year. */
const gregorian = (y: number) => (y >= 2400 && y <= 2700 ? y - 543 : y);
export function toDate(raw: string | undefined): string {
  let t = asciiDigits(raw ?? "").trim();
  const cjk = /^(\d{4})\s*[年\/.-]\s*(\d{1,2})\s*[月\/.-]\s*(\d{1,2})/.exec(t); // 2026年11月3日
  if (cjk) { const v = `${gregorian(+cjk[1])}-${cjk[2].padStart(2, "0")}-${cjk[3].padStart(2, "0")}`; if (parseISO(v) !== null) return v; }
  const be = /^(\d{1,2})[./-](\d{1,2})[./-](2[4-7]\d{2})\b/.exec(t); // 03/11/2569
  if (be) t = `${be[1]}/${be[2]}/${gregorian(+be[3])}`;
  if (parseISO(t.slice(0, 10)) !== null) return t.slice(0, 10);
  const ymd = /^(\d{4})[/.](\d{1,2})[/.](\d{1,2})/.exec(t); // 2026/11/03
  if (ymd) { const v = `${ymd[1]}-${ymd[2].padStart(2, "0")}-${ymd[3].padStart(2, "0")}`; if (parseISO(v) !== null) return v; }
  const named = /^(\d{1,2})(?:st|nd|rd|th|\.|º)?[ -]([\p{L}]{3,12})\.?,?[ -](\d{2,4})/u.exec(t); // 3 Nov 2026, 3 janv. 2026, 3 déc 2026
  if (named) {
    const word = named[2].toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
    const mon = MONTH_NUM[word.startsWith("sept") ? "sep" : word.slice(0, 3)] ?? (word.startsWith("juil") ? 7 : word.startsWith("juin") ? 6 : word.startsWith("mars") ? 3 : word.startsWith("mai") ? 5 : undefined);
    if (mon) {
      const y = named[3].length === 2 ? `20${named[3]}` : String(gregorian(+named[3]));
      const v = `${y}-${String(mon).padStart(2, "0")}-${named[1].padStart(2, "0")}`;
      if (parseISO(v) !== null) return v;
    }
  }
  const m = /^(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})$/.exec(t);
  if (!m) return "";
  const y = m[3].length === 2 ? `20${m[3]}` : m[3];
  const iso = `${y}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`; // day first, as in most bank exports
  return parseISO(iso) !== null ? iso : "";
}

/** How the file marks money leaving the account. Never guessed silently: see `ambiguous`. */
export type SignConvention = "negative-out" | "positive-out" | "split-columns";
export const CONVENTION_LABEL: Record<SignConvention, string> = {
  "negative-out": "Payments are negative (-12.50), money received is positive",
  "positive-out": "Payments are positive (12.50), refunds and money received are negative",
  "split-columns": "Separate Debit (paid out) and Credit (received) columns",
};

export interface StatementRow { line: number; status: "out" | "in" | "unreadable"; reason?: string; raw: string }
export interface ParsedStatement {
  txs: BankTx[];
  /** Money received (ignored for duplicate payments, but counted and listed so nothing disappears silently). */
  incoming: BankTx[];
  unreadable: StatementRow[];
  /** Kept for callers that only need a count. */
  skipped: number;
  convention?: SignConvention;
  /** True for a single Amount column with no convention chosen yet: the file cannot say which sign means "paid out". The caller must ask. */
  ambiguous?: boolean;
  /** A best guess to pre-select when asking (never applied by itself). */
  suggested?: SignConvention;
  error?: string;
}

/** At least 2 decimals, and never fewer than the statement gave, so a 3-decimal currency (BHD, KWD) is not rounded into a wrong amount. */
const exact = (d: Decimal) => d.toFixed(Math.max(2, d.decimalPlaces()));

/**
 * Rows with no headers: find the column that holds dates, the one that holds amounts and the one with the most text, and rebuild a
 * plain Date,Description,Amount table. Returns null unless the data is clearly a list of dated amounts.
 */
function inferStatementCsv(rows: string[][]): string | null {
  const width = Math.max(0, ...rows.map((r) => r.length));
  if (width < 2 || rows.length < 1) return null;
  const share = (i: number, ok: (c: string) => boolean) => rows.filter((r) => ok(r[i] ?? "")).length / rows.length;
  let dateC = -1, best = 0;
  for (let i = 0; i < width; i++) { const f = share(i, (c) => toDate(c) !== ""); if (f > best && f >= 0.6) { best = f; dateC = i; } }
  if (dateC < 0) return null;
  const numeric = (c: string) => /\d/.test(c) && toAmount(c) !== null && toDate(c) === "";
  const amountC = Array.from({ length: width }, (_, i) => i).find((i) => i !== dateC && share(i, numeric) >= 0.6) ?? -1;
  if (amountC < 0) return null;
  let descC = -1, longest = 0;
  for (let i = 0; i < width; i++) {
    if (i === dateC || i === amountC || share(i, numeric) >= 0.6) continue;
    const avg = rows.reduce((t, r) => t + (r[i] ?? "").trim().length, 0) / rows.length;
    if (avg > longest) { longest = avg; descC = i; }
  }
  if (descC < 0) return null;
  const q = (v: string) => `"${v.replace(/"/g, '""').trim()}"`;
  const out = ["Date,Description,Amount"];
  for (const r of rows) { const d = toDate(r[dateC]); if (d && toAmount(r[amountC]) !== null) out.push(`${d},${q(r[descC] ?? "")},${q(r[amountC] ?? "")}`); }
  return out.length > 1 ? out.join("\n") : null;
}

/** The statement's column names, used to remember which sign convention the user chose for this bank's format. */
export function statementSignature(text: string): string {
  const first = text.replace(/^\uFEFF/, "").split(/\r?\n/, 1)[0] ?? "";
  return first.toLowerCase().replace(/[^a-z0-9,;\t]+/g, " ").split(/[,;\t]/).map((h) => h.trim()).filter(Boolean).join("|");
}

export const INCOMING_WORDS = /\b(refund|reversal|rebate|cashback|credit note|payment received|deposit|received|incoming|transfer in)\b/i;

/** Reads a bank or card statement CSV. Only money going out is kept; everything else is accounted for in `incoming` / `unreadable`. */
export function parseStatement(text: string, opts: { convention?: SignConvention; columns?: StatementColumns } = {}): ParsedStatement {
  const empty = { txs: [], incoming: [], unreadable: [], skipped: 0 };
  // Excel and bank exports commonly prefix UTF-8 CSVs with a BOM. Strip it before delimiter/header detection.
  const content = text.replace(/^\uFEFF/, "");
  const first = content.split(/\r?\n/, 1)[0] ?? "";
  const delimiter = [",", ";", "\t"].map((d) => [d, first.split(d).length] as const).sort((a, b) => b[1] - a[1])[0][0];
  const rows = splitRows(content, delimiter);
  if (rows.length < 2) return { ...empty, error: "The file needs a header row and at least one transaction." };
  const head = rows[0].map((h) => h.trim().toLowerCase());
  const find = (re: RegExp) => head.findIndex((h) => re.test(h));
  const pick = (name: string | undefined) => (name ? head.indexOf(name.trim().toLowerCase()) : -1);
  const chosen = opts.columns && { date: pick(opts.columns.date), description: pick(opts.columns.description), amount: pick(opts.columns.amount), currency: pick(opts.columns.currency), reference: pick(opts.columns.reference) };
  const usePreset = !!chosen && chosen.date >= 0 && chosen.description >= 0 && chosen.amount >= 0;
  let dateI = find(/date|datum|fecha|data\b/);
  let descIs = head.map((h, i) => (/(description|details|memo|narrative|reference|payee|merchant|name|particulars|omschrijving|beschrijving|verwendungszweck|buchungstext|libell|concepto|descripci)/.test(h) ? i : -1)).filter((i) => i >= 0);
  let outI = find(/(debit|d[eé]bit|withdrawal|paid out|money out|outgoing|soll|af\b)/);
  let inI = find(/(credit|cr[eé]dit|deposit|paid in|money in|incoming|haben|bij\b)/);
  // "Debit Amount" / "Credit Amount" are the split columns, not the single signed Amount column.
  const amountMatch = find(/^(amount|value|sum)\b|\bamount\b/);
  // Column names in other languages (French, Italian, Portuguese, Polish, Nordic, Turkish, Indonesian, Vietnamese, Thai, Burmese, Japanese, Chinese, Korean, Hindi, Arabic, Russian, Greek and more) are a second opinion.
  const taken = new Set<number>();
  if (dateI < 0) dateI = findRole(head, "date");
  if (dateI >= 0) taken.add(dateI);
  if (outI < 0) outI = findRole(head, "out", taken);
  if (outI >= 0) taken.add(outI);
  if (inI < 0) inI = findRole(head, "in", taken);
  if (inI >= 0) taken.add(inI);
  if (!descIs.length) descIs = head.map((h, i) => (!taken.has(i) && rolesOf(h).includes("desc") ? i : -1)).filter((i) => i >= 0);
  let amountI = amountMatch === outI || amountMatch === inI ? -1 : amountMatch;
  if (amountI < 0 && outI < 0 && inI < 0) amountI = findRole(head, "amount", taken);
  if (usePreset) {
    dateI = chosen.date; amountI = chosen.amount; outI = -1; inI = -1;
    descIs = [chosen.description, chosen.reference].filter((n) => n >= 0);
  }
  if (dateI < 0 || !descIs.length || (amountI < 0 && outI < 0)) {
    // No usable header row (rows copied from a bank website, or an export without headers): work out the columns from the data itself.
    const spaced = content.split(/\r?\n/).filter((l) => l.trim()).map((l) => l.trim().split(/\s{2,}|\t/)); // columns separated by runs of spaces
    const inferred = inferStatementCsv(rows.some((r) => r.length >= 2) ? rows : spaced);
    if (inferred) return parseStatement(inferred, opts);
  }
  if (dateI < 0 || !descIs.length || (amountI < 0 && outI < 0)) return { ...empty, error: "Couldn't find the date, description and amount columns. Export your statement as CSV with headers such as Date, Description and Amount." };

  const split = outI >= 0 && amountI < 0;
  const currencyI = usePreset && chosen.currency >= 0 ? chosen.currency : find(/^(currency|ccy|valuta|munt|währung|devise|moneda)$/);
  const parsed = rows.slice(1).map((r, k) => ({ r, line: k + 2 }));
  const convention: SignConvention | undefined = split ? "split-columns" : opts.convention;
  let ambiguous = false;
  let suggested: SignConvention | undefined;
  if (!split && !convention) {
    // One Amount column never says which sign means "paid out": banks use negatives for payments, card statements use positives
    // (and negatives for refunds). A wrong guess would show a refund as a payment and miss real double payments, so ask.
    const rowsWithAmount = parsed.map(({ r }) => ({ a: toAmount(r[amountI]), memo: descIs.map((i) => r[i] ?? "").join(" ") })).filter((x): x is { a: string; memo: string } => x.a !== null);
    if (rowsWithAmount.length > 0) {
      ambiguous = true;
      const neg = rowsWithAmount.filter((x) => x.a.startsWith("-")), pos = rowsWithAmount.filter((x) => !x.a.startsWith("-"));
      const hint = (rows: typeof neg) => rows.filter((x) => INCOMING_WORDS.test(x.memo)).length;
      if (neg.length && pos.length) suggested = hint(neg) > hint(pos) || (hint(neg) === hint(pos) && neg.length < pos.length) ? "positive-out" : "negative-out";
      else suggested = neg.length ? "negative-out" : "positive-out";
    }
  }
  if (ambiguous) return { ...empty, ambiguous: true, suggested };

  const txs: BankTx[] = [], incoming: BankTx[] = [], unreadable: StatementRow[] = [];
  for (const { r, line } of parsed) {
    if (!r.some((c) => c.trim())) continue;
    const raw = r.map((c) => c.trim()).filter(Boolean).join(" · ").slice(0, 160);
    const date = toDate(r[dateI]);
    const code = currencyI >= 0 ? r[currencyI]?.trim().toUpperCase() : undefined;
    const currency = code && /^[A-Z]{3}$/.test(code) ? code : undefined; // "Valuta" can also be a value date
    const description = descIs.map((i) => r[i]?.trim()).filter(Boolean).join(" ").slice(0, 200);
    let out: string | null = null, inn: string | null = null, unclear = "";
    if (split) {
      const o = toAmount(r[outI]), c = inI >= 0 ? toAmount(r[inI]) : null;
      const oNz = o !== null && !D(o).isZero(), cNz = c !== null && !D(c).isZero();
      if (oNz && cNz) unclear = "Both the Debit and Credit columns have an amount";
      else if (oNz) out = o!.replace("-", "");
      else if (cNz) inn = c!.replace("-", ""); // a 0.00 debit must not hide the real credit beside it
      else if (o !== null || c !== null) out = "0"; // a genuinely empty movement: nothing to match
      else unclear = "No readable amount in the Debit or Credit column";
    } else {
      const a = toAmount(r[amountI]);
      if (a === null) unclear = `Amount "${(r[amountI] ?? "").trim().slice(0, 20) || "(empty)"}" is not a number`;
      else {
        const negative = a.startsWith("-"), abs = negative ? a.slice(1) : a;
        if ((convention === "negative-out") === negative) out = abs; else inn = abs;
      }
    }
    if (!date) unclear = unclear || `Date "${(r[dateI] ?? "").trim().slice(0, 20) || "(empty)"}" is not recognised (use YYYY-MM-DD or DD/MM/YYYY)`;
    if (!description) unclear = unclear || "No description";
    const before = txs.length;
    if (unclear) { unreadable.push({ line, status: "unreadable", reason: unclear, raw }); continue; }
    if (inn !== null && D(inn).gt(0)) incoming.push({ date, description, amount: exact(D(inn)), line });
    else if (out !== null && D(out).gt(0)) txs.push({ date, description, amount: exact(D(out)), line });
    if (currency && txs.length > before) txs[txs.length - 1].currency = currency;
  }
  return { txs, incoming, unreadable, skipped: unreadable.length, convention };
}

/** Scoped by who the payments are for, so two vendors with payments of the same date, amount and row never share an id (a dismissal or tracked case for one must not hide the other). */
const idOf = (scope: string, txs: BankTx[]) => `${scope}#${txs.map((t) => `${t.date}|${t.amount}|${t.line}`).join(";")}`;
const sameVendor = (inv: Invoice, bills: Invoice[]) => bills.filter((b) => b.currency === inv.currency && normalizeVendor(b.vendorName) === normalizeVendor(inv.vendorName));
const days = (a: string, b: string) => Math.abs(((parseISO(a) ?? 0) - (parseISO(b) ?? 0)) / 86_400_000);
const words = (s: string) => vendorAliasKeys(s).flatMap((k) => k.split(/\s+/)).filter((w) => w.length >= 4);

const sameAmount = (tx: BankTx, inv: Invoice) => D(tx.amount).eq(D(inv.total)) && (!tx.currency || tx.currency === inv.currency);
function numberInMemo(tx: BankTx, inv: Invoice): boolean {
  const target = normalizeInvoiceNumber(inv.number);
  if (target.length < 3) return false;
  const tokens = tx.description.normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  // Join small adjacent groups to support invoice numbers written with different separators, but require a whole match.
  for (let start = 0; start < tokens.length; start++) {
    for (let count = 1; count <= Math.min(5, tokens.length - start); count++) {
      if (normalizeInvoiceNumber(tokens.slice(start, start + count).join("-")) === target) return true;
    }
  }
  return false;
}
export const vendorInMemo = (tx: BankTx, inv: Invoice) => { const memo = normalizeVendor(stripDescriptor(tx.description)); return words(inv.vendorName).some((w) => memo.includes(w)); };

/** Money paid twice. Matching is deliberately conservative and always shows its reasoning; the user decides. */
export function findDuplicatePayments(txs: BankTx[], invoices: Invoice[]): DuplicatePayment[] {
  const bills = invoices.filter((i) => !i.isCredit && !isSimulated(i));
  const out: DuplicatePayment[] = [];
  const used = new Set<number>();

  // 1. The memo names the invoice number: two such payments for one invoice is a double payment.
  const byInvoice = new Map<string, { inv: Invoice; hits: BankTx[] }>();
  for (const t of txs) {
    // The same number and amount can exist at two vendors: use the vendor name to choose, and never guess between equals.
    let candidates = bills.filter((i) => sameAmount(t, i) && numberInMemo(t, i));
    if (candidates.length > 1) candidates = candidates.filter((i) => vendorInMemo(t, i));
    if (candidates.length !== 1) continue;
    const inv = candidates[0];
    used.add(t.line);
    const g = byInvoice.get(inv.id) ?? { inv, hits: [] };
    g.hits.push(t); byInvoice.set(inv.id, g);
  }
  for (const { inv, hits } of byInvoice.values()) {
    if (hits.length < 2) continue;
    out.push({ id: idOf(inv.id, hits), strength: "strong", alternatives: sameVendor(inv, bills),
      reasons: [`Each payment is ${inv.total}, exactly the total of invoice ${inv.number}.`, `Each description contains the invoice number ${inv.number}.`, `${hits.length} payments, but the invoice was billed once.`],
      kind: "same-invoice", vendorName: inv.vendorName, invoice: inv, txs: hits, refundable: D(inv.total).times(hits.length - 1),
      why: `${hits.length} payments of ${inv.total} quote invoice ${inv.number} from ${inv.vendorName}, which was billed once.` });
  }

  // 1b. A second payment quoting the same number for a different amount: together they come to more than the bill.
  for (const inv of bills) {
    if (byInvoice.has(inv.id) && byInvoice.get(inv.id)!.hits.length >= 2) continue;
    const quoted = txs.filter((t) => D(t.amount).gt(0) === D(inv.total).gt(0) && (!t.currency || t.currency === inv.currency) && numberInMemo(t, inv) && vendorInMemo(t, inv));
    // One payment must be the bill in full, and the others close to it: instalments add up to the total and stay quiet.
    if (quoted.length !== 2 || !quoted.some((t) => sameAmount(t, inv))) continue;
    const other = quoted.find((t) => !sameAmount(t, inv));
    if (!other || D(other.amount).lt(D(inv.total).times("0.9")) || D(other.amount).gt(D(inv.total).times("1.1"))) continue;
    quoted.forEach((t) => used.add(t.line));
    out.push({ id: idOf(inv.id, quoted), strength: "medium", alternatives: sameVendor(inv, bills),
      reasons: [`Both descriptions contain the invoice number ${inv.number}.`, `One payment is exactly ${inv.total}; the other is ${other.amount}.`],
      kind: "same-invoice", vendorName: inv.vendorName, invoice: inv, txs: quoted, refundable: D(other.amount),
      why: `Invoice ${inv.number} from ${inv.vendorName} was paid in full, then ${other.amount} was paid against it again.` });
  }

  // 2. Only the vendor is in the memo: a vendor that bills the same amount monthly is normal, so flag only payments beyond the invoices on file.
  const byVendorAmount = new Map<string, { vendor: Invoice[]; hits: BankTx[] }>();
  for (const t of txs.filter((x) => !used.has(x.line))) {
    const candidates = bills.filter((i) => sameAmount(t, i) && vendorInMemo(t, i));
    if (!candidates.length) continue;
    const key = `${normalizeVendor(candidates[0].vendorName)}|${t.amount}|${t.currency ?? candidates[0].currency}`;
    const g = byVendorAmount.get(key) ?? { vendor: candidates, hits: [] };
    g.hits.push(t); byVendorAmount.set(key, g);
  }
  for (const { vendor, hits: vendorOnly } of byVendorAmount.values()) {
    // An invoice already paid more than once by quoted-number payments belongs to the strong match above: it cannot also explain these.
    const reserved = new Set(vendor.filter((i) => (byInvoice.get(i.id)?.hits.length ?? 0) >= 2).map((i) => i.id));
    const free = vendor.filter((i) => !reserved.has(i.id));
    // A payment that quoted one of the remaining invoices already used up that invoice's single payment, so count it too.
    const numbered = free.flatMap((i) => { const g = byInvoice.get(i.id); return g && g.hits.length === 1 ? g.hits : []; });
    const hits = [...numbered, ...vendorOnly];
    const extra = hits.length - free.length;
    hits.forEach((t) => used.add(t.line)); // explained by an invoice, so the repeat-charge pattern below must not flag them again
    if (extra <= 0) continue;
    const ref = free[0] ?? vendor[0];
    const n = (k: number) => `${k} invoice${k === 1 ? "" : "s"}`;
    out.push({ id: idOf(ref.id, hits), strength: "medium", alternatives: sameVendor(ref, bills),
      reasons: [`Each payment is ${hits[0].amount}, the same as ${n(free.length)} from ${ref.vendorName} still unpaid by a quoted-number payment.`,
        numbered.length ? `${numbered.length} payment${numbered.length === 1 ? "" : "s"} quote${numbered.length === 1 ? "s" : ""} an invoice number; the other ${vendorOnly.length} only mention the vendor name.` : `Descriptions mention the vendor name, but no invoice number.`,
        `${hits.length} payments against ${n(free.length)} of that amount.`],
      kind: "same-invoice", covered: free.length, vendorName: ref.vendorName, invoice: ref, txs: hits, refundable: D(hits[0].amount).times(extra),
      why: `${hits.length} payments of ${hits[0].amount} went to ${ref.vendorName}, but only ${n(free.length)} of that amount ${free.length === 1 ? "is" : "are"} on file to explain them.` });
  }
  // Same amount and memo again within 7 days, not already explained above.
  const rest = txs.filter((t) => !used.has(t.line));
  const seen = new Set<number>();
  for (const t of rest) {
    if (seen.has(t.line)) continue;
    const twins = rest.filter((u) => !seen.has(u.line) && u.amount === t.amount && u.currency === t.currency && normalizeVendor(u.description) === normalizeVendor(t.description) && days(u.date, t.date) <= 7);
    if (twins.length >= 2) {
      twins.forEach((u) => seen.add(u.line));
      out.push({
        id: idOf(normalizeVendor(t.description), twins), strength: "weak",
        reasons: [`Same amount (${t.amount}) and description, ${twins.length} times within 7 days.`, "No invoice on file matches, so this is only a pattern."],
        kind: "repeat-charge", vendorName: t.description.slice(0, 60), txs: twins, refundable: D(t.amount).times(twins.length - 1),
        why: `The same ${t.amount} went to "${t.description.slice(0, 50)}" ${twins.length} times within a week. Fine for a subscription that bills often; worth a look if it should have been one payment.`,
      });
    }
  }
  return out.sort((a, b) => Number(b.refundable) - Number(a.refundable));
}

export interface Corrections {
  dismissed: ReadonlySet<string>;
  /** Transaction lines the user says do not belong to a suggestion. */
  removed: ReadonlySet<number>;
  /** Suggestion id -> invoice the user says it really relates to. */
  relinked: ReadonlyMap<string, string>;
}

/** Applies the user's corrections. A suggestion with fewer than two payments left is no longer a duplicate and drops out; the amount is recomputed. */
export function applyCorrections(dups: DuplicatePayment[], c: Corrections): { shown: DuplicatePayment[]; dismissed: DuplicatePayment[] } {
  const shown: DuplicatePayment[] = [], dismissed: DuplicatePayment[] = [];
  for (const d of dups) {
    if (c.dismissed.has(d.id)) { dismissed.push(d); continue; }
    const txs = d.txs.filter((t) => !c.removed.has(t.line));
    const covered = d.covered ?? 1;
    if (txs.length <= covered) continue;
    const linked = d.alternatives?.find((i) => i.id === c.relinked.get(d.id)) ?? d.invoice;
    // Payments need not be equal (a bill paid in full, then a near amount again). Full payments of the bill explain the invoices on
    // file first; whatever is left over is what was paid too much.
    const full = (t: BankTx) => (linked && D(t.amount).eq(D(linked.total)) ? 1 : 0);
    const extra = [...txs].sort((a, b) => full(b) - full(a)).slice(covered);
    const paid = txs.every((t) => D(t.amount).eq(D(txs[0].amount))) ? `of ${txs[0].amount}` : `(${txs.map((t) => t.amount).join(" and ")})`;
    const changed = txs.length !== d.txs.length || linked !== d.invoice;
    // The original reasons describe the original payments and invoice; once the user changes either, say so instead of repeating stale evidence.
    const edited = changed ? {
      strength: "weak" as const,
      reasons: [`You adjusted this match: ${txs.length} payment${txs.length === 1 ? "" : "s"} ${paid}${linked ? `, compared with invoice ${linked.number} from ${linked.vendorName}` : ""}.`],
      why: `After your changes, ${txs.length} payment${txs.length === 1 ? "" : "s"} ${paid} remain against ${covered} invoice${covered === 1 ? "" : "s"} on file.`,
      ...(linked ? { vendorName: linked.vendorName } : {}),
    } : {};
    shown.push({ ...d, ...edited, invoice: linked, txs, refundable: extra.reduce((sum, t) => sum.plus(D(t.amount)), D(0)) });
  }
  return { shown, dismissed };
}
