import { D } from "../audit/money";
import { looseAmount } from "./loose";

/**
 * Reads a utility-style statement from reading rows ("Label    amount"): a block of charges, an optional "charge for current period"
 * subtotal, and a "please pay" total. It only answers when the charges add up to the stated period total (or to the amount to pay),
 * so a misread row can never slip through as a plausible bill. Returns Overbill's own `Key: value` / `a | b | c | d` text, or null.
 */

const MONEY = /-?\s?[€$£¥]?\s?-?\d[\d.,]*\d/g;
const NOT_A_CHARGE = /previous\s+(bill|balance)|payment|balance\s+(carried|brought)|carried\s+forward|brought\s+forward|deposit|^total\b|please\s+pay|amount\s+due|total\s+due|pay\s+this|te\s+betalen|vorig|saldo/i;
const PERIOD_TOTAL = /(?:charges?|total)\s+for\s+(?:the\s+)?current\s+period|current\s+(?:period\s+)?charges?|this\s+period|totaal\s+deze\s+periode|nieuwe\s+kosten/i;
const PAY = /please\s+pay\s+this\s+amount|please\s+pay|amount\s+due|total\s+due|pay\s+this\s+amount|balance\s+due|te\s+betalen|total\s+to\s+pay/i;
const COMPANY = /\b(co\.?|ltd\.?|limited|inc\.?|llc|corp\.?|company|b\.?v\.?|n\.?v\.?|gmbh|plc|s\.?a\.?)\b/i;

const lastAmount = (row: string): { value: string; negative: boolean; index: number } | null => {
  let found: { value: string; negative: boolean; index: number } | null = null;
  for (const m of row.matchAll(MONEY)) {
    const raw = m[0];
    if (!/[.,]\d{2}$/.test(raw.trim())) continue; // statement figures carry two decimals; meter readings and dates do not
    const v = looseAmount(raw.replace(/-/g, ""));
    if (v !== null) found = { value: v, negative: raw.includes("-"), index: m.index ?? 0 };
  }
  return found;
};
const near = (a: string, b: string) => D(a).minus(D(b)).abs().lte("0.02");
const dayFirst = (s: string) => {
  const y = /\b(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})\b/.exec(s);
  if (y) return `${y[1]}-${y[2].padStart(2, "0")}-${y[3].padStart(2, "0")}`;
  const m = /(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/.exec(s);
  return m ? `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : null;
};
/** The company name from a row that may carry OCR junk beside it. */
const companyIn = (row: string) => row.split(/\s{2,}/).filter((seg) => COMPANY.test(seg) && /[A-Za-z]{4}/.test(seg)).sort((a, b) => (b.match(/[A-Za-z]/g)?.length ?? 0) - (a.match(/[A-Za-z]/g)?.length ?? 0))[0];
const ACCOUNT_RX = /account\s*(?:number|no\.?|num\w*)/i;
const accountIn = (t: string) => /(\d[\d-]{5,}\d)/.exec(t)?.[1]?.replace(/-/g, "") ?? null;

type Item = { desc: string; qty: string; unit: string; total: string };
type Parts = { items: Item[]; discounts: ReturnType<typeof D>; total: string; notes: string[] };

export function statementToText(rows: string[]): { text: string; notes: string[] } | null {
  const body = rows.map((r) => r.replace(/[|\\]/g, " ").replace(/\s{2,}/g, "  ").trim()).filter(Boolean);
  const parts = blockMode(body) ?? anchoredMode(body);
  return parts ? render(body, parts) : null;
}

/** Mode 1: a "Charge for Current Period" heading, the charges under it, and a subtotal that equals their sum. */
function blockMode(body: string[]): Parts | null {
  const notes: string[] = [];

  // Start of the charges block: a heading with no amount, such as "Charge for Current Period".
  const head = body.findIndex((r) => PERIOD_TOTAL.test(r) && !lastAmount(r));
  if (head < 0) return null;
  const items: Item[] = [];
  let discounts = D(0), periodTotal: string | undefined, parent = "";
  for (let i = head + 1; i < body.length; i++) {
    const row = body[i], amt = lastAmount(row);
    if (/^account\s+summary/i.test(row)) break;
    if (!amt) { if (/[A-Za-z]{4}/.test(row)) parent = row.replace(/[:©®]+\s*$/, "").trim(); continue; }
    const desc = row.slice(0, amt.index).replace(/\s+/g, " ").trim();
    if (!/[A-Za-z]{3}/.test(desc) && !/units?/i.test(desc)) {
      // An amount on its own is the block's subtotal only when it equals the charges so far; otherwise it belongs to something beside the block (a "please pay" panel).
      const sofar = items.reduce((t, l) => t.plus(D(l.total)), D(0)).minus(discounts).toFixed(2);
      if (items.length && near(sofar, amt.value)) { periodTotal = amt.value; break; }
      continue;
    }
    if (NOT_A_CHARGE.test(desc)) break;
    if (amt.negative) { discounts = discounts.plus(D(amt.value)); continue; }
    const u = /(\d[\d,]*(?:\.\d+)?)\s*units?\s*[x×]\s*(\d+(?:\.\d+)?)\s*(¢|c\b|cents?)?/i.exec(desc);
    if (u) {
      const qty = u[1].replace(/,/g, ""), rate = D(u[2]);
      const label = `${parent ? parent + " " : ""}${desc.slice(0, u.index).trim()}`.trim();
      // The unit mark ("¢/unit") is easily misread, so the row's own amount decides whether the rate is in dollars or in cents.
      const unit = near(D(qty).times(rate).toFixed(2), amt.value) ? rate : near(D(qty).times(rate).div(100).toFixed(2), amt.value) ? rate.div(100) : null;
      if (!unit) return null; // the line's own arithmetic must hold, or we do not guess
      items.push({ desc: label || "Charge", qty, unit: unit.toDecimalPlaces(6).toFixed(), total: amt.value });
    } else items.push({ desc, qty: "1", unit: amt.value, total: amt.value });
  }
  if (!items.length) return null;

  const sum = items.reduce((a, l) => a.plus(D(l.total)), D(0));
  const net = sum.minus(discounts).toFixed(2);
  let pay: string | undefined;
  for (let i = 0; i < body.length; i++) {
    if (!PAY.test(body[i])) continue;
    const a = lastAmount(body[i]) ?? lastAmount(body[i + 1] ?? "");
    if (a) { pay = a.value; break; }
  }
  const stated = periodTotal ?? body.map((r) => (PERIOD_TOTAL.test(r) ? lastAmount(r)?.value : undefined)).find(Boolean);
  const total = stated && near(net, stated) ? stated : !stated && pay && near(net, pay) ? pay : null;
  if (!total) return null; // the charges do not add up to anything the bill states: leave it to the person
  if (pay && !near(pay, total)) notes.push(`The bill asks you to pay ${pay}, which differs from this period's charges of ${total} (a balance carried forward or rounding). The checks use the charges for this period.`);

  return { items, discounts, total, notes };
}

/**
 * Mode 2: no tidy block. Find the stated "payment amount", then the one set of charge rows (subtotals excluded by construction) that adds up to it,
 * allowing for "odd cents carried forward" that the bill itself states. Refuses when no set, or more than one set, fits.
 */
function anchoredMode(body: string[]): Parts | null {
  const notes: string[] = [];
  const cents = (v: string) => Math.round(Number(v) * 100);
  let pay: string | undefined;
  for (let i = 0; i < body.length && !pay; i++) {
    if (!/payment\s+amount|please\s+pay\s+this\s+amount|amount\s+due|total\s+due|te\s+betalen/i.test(body[i])) continue;
    for (const row of [body[i], body[i + 1], body[i + 2], body[i - 1]]) { const a = row ? lastAmount(row) : null; if (a && !a.negative) { pay = a.value; break; } }
  }
  if (!pay) return null;
  const carried = /carried\s+forward\D{0,12}?(\d+[.,]\d{2})/i.exec(body.join("  "))?.[1];
  const targets = [pay, ...(carried ? [D(pay).plus(D(looseAmount(carried) ?? "0")).toFixed(2)] : [])];

  const cand: (Item & { c: number })[] = [];
  let section = "";
  for (const row of body) {
    const amt = lastAmount(row);
    if (!amt) { const range = /(\d{4}\/\d{2}\/\d{2}).*?(\d{4}\/\d{2}\/\d{2})/.exec(row); if (range) section = `${range[1]}–${range[2]}`; continue; }
    const desc = row.slice(0, amt.index).replace(/\s+/g, " ").trim();
    if (!/[A-Za-z]{3}/.test(desc)) section = ""; // an amount on its own closes the period it summed up
    if (amt.negative || !/[A-Za-z]{4}/.test(desc) || (NOT_A_CHARGE.test(desc) && !/^deposit\b/i.test(desc)) || /payment\s+amount|carried|bal\s*b\/f|self-reading/i.test(desc) || desc.length > 80) continue;
    const label = `${desc.replace(/[:©®]+$/, "").trim()}${section ? ` (${section})` : ""}`;
    cand.push({ desc: label, qty: "1", unit: amt.value, total: amt.value, c: cents(amt.value) });
  }
  // A generic restatement ("Other Charges") beside a specific charge of the same amount ("Deposit") is the same money: keep the specific one.
  for (let i = cand.length - 1; i >= 0; i--) if (/^other\s+charges?\b|^charges?\b/i.test(cand[i].desc) && cand.some((o, j) => j !== i && o.c === cand[i].c && !/^other\s+charges?\b|^charges?\b/i.test(o.desc))) cand.splice(i, 1);
  if (cand.length < 2 || cand.length > 24) return null;
  cand.sort((a, b) => b.c - a.c);
  const suffix = cand.map((_, i) => cand.slice(i).reduce((t, x) => t + x.c, 0));
  for (const target of targets) {
    const goal = cents(target);
    // Two answers made of the same amounts (a charge and its restatement, such as "Deposit" and "Other Charges") count as one.
    let best: number[] | null = null, bestCount = 0, sigs = new Set<string>();
    const walk = (i: number, left: number, picked: number[]) => {
      if (left === 0) {
        const sig = picked.map((k) => cand[k].c).sort((a, b) => a - b).join(",");
        if (picked.length > bestCount) { best = [...picked]; bestCount = picked.length; sigs = new Set([sig]); } else if (picked.length === bestCount) sigs.add(sig);
        return;
      }
      if (i >= cand.length || left < 0 || suffix[i] < left) return;
      picked.push(i); walk(i + 1, left - cand[i].c, picked); picked.pop();
      walk(i + 1, left, picked);
    };
    walk(0, goal, []);
    if (best && bestCount >= 2 && sigs.size === 1) {
      if (target !== pay) notes.push(`The bill states odd cents carried forward, so the charges (${target}) are ${pay} to pay plus ${D(target).minus(pay).toFixed(2)} carried to the next bill.`);
      return { items: (best as number[]).sort((a, b) => a - b).map((i) => ({ desc: cand[i].desc, qty: "1", unit: cand[i].unit, total: cand[i].total })), discounts: D(0), total: target, notes };
    }
  }
  return null;
}

function render(body: string[], { items, discounts, total, notes }: Parts): { text: string; notes: string[] } {
  const sum = items.reduce((a, l) => a.plus(D(l.total)), D(0));
  const vendor = body.map((r) => (/^(?:date|account)/i.test(r) ? undefined : companyIn(r))).find(Boolean) ?? body.find((r) => /^[A-Za-z][A-Za-z .,&'-]{5,}$/.test(r)) ?? "";
  let date: string | null = null, account: string | null = null;
  body.forEach((r, i) => {
    const near2 = `${r} ${body[i + 1] ?? ""}`;
    // OCR often drops the word before "date", so a row that starts with "date :" counts too (but not "Self-reading date").
    if (!date && (/date\s*of\s*bil|bill(?:ing)?\s*date|invoice\s*date|factuurdatum/i.test(r) || (/^\W*(?:\S{1,12}\s+)?date\s*:/i.test(r) && !/read/i.test(r)))) date = dayFirst(near2);
    if (!account && ACCOUNT_RX.test(r)) account = accountIn(near2);
  });
  const dueRow = body.find((r) => /(?:pay|due)\b.*\b(?:by|on|before)\b/i.test(r) && dayFirst(r));
  const due = dueRow ? dayFirst(dueRow.slice(dueRow.search(/(?:pay|due)\b.*\b(?:by|on|before)\b/i))) : null;
  const all = body.join(" ");
  const currency = /\bhk\$|\bhkd\b|hong\s?kong/i.test(all) ? "HKD" : /€|\beur\b/i.test(all) ? "EUR" : /£/.test(all) ? "GBP" : /\$/.test(all) ? "USD" : "";
  if (/\$/.test(all) && !/hk|hong/i.test(all)) notes.push("A $ sign can mean several currencies. Check the currency.");
  const lines = items.map((l) => `${l.desc.replace(/\|/g, " ")} | ${l.qty} | ${l.unit} | ${l.total}`);
  return {
    text: [
      `Vendor: ${vendor.replace(/^the\s+/i, "The ")}`,
      account || date ? `Invoice: ${[account, (date as string | null)?.replace(/-/g, "")].filter(Boolean).join("-")}` : "",
      date ? `Date: ${date}` : "", due && due !== date ? `Due: ${due}` : "", currency ? `Currency: ${currency}` : "",
      `Subtotal: ${sum.toFixed(2)}`, discounts.gt(0) ? `Discount: ${discounts.toFixed(2)}` : "", `Total: ${total}`,
      ...lines,
    ].filter(Boolean).join("\n"),
    notes: ["Read by column layout from a photo. Check every line against the bill.", ...notes],
  };
}
