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
const dayFirst = (s: string) => { const m = /(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/.exec(s); return m ? `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : null; };

export function statementToText(rows: string[]): { text: string; notes: string[] } | null {
  const body = rows.map((r) => r.replace(/[|\\]/g, " ").replace(/\s{2,}/g, "  ").trim()).filter(Boolean);
  const notes: string[] = [];

  // Start of the charges block: a heading with no amount, such as "Charge for Current Period".
  const head = body.findIndex((r) => PERIOD_TOTAL.test(r) && !lastAmount(r));
  if (head < 0) return null;
  const items: { desc: string; qty: string; unit: string; total: string }[] = [];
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

  const vendor = body.find((r) => COMPANY.test(r) && /[A-Za-z]{4}/.test(r) && !/^(?:date|account)/i.test(r)) ?? body.find((r) => /^[A-Za-z][A-Za-z .,&'-]{5,}$/.test(r)) ?? "";
  let date: string | null = null, account: string | null = null;
  body.forEach((r, i) => {
    const near2 = `${r} ${body[i + 1] ?? ""}`;
    if (!date && /date\s*of\s*bil|bill\s*date|invoice\s*date|factuurdatum/i.test(r)) date = dayFirst(near2);
    if (!account && /account\s*(?:number|no\.?)/i.test(r)) account = /\b(\d{6,})\b/.exec(near2)?.[1] ?? null;
  });
  const all = body.join(" ");
  const currency = /\bhk\$|\bhkd\b|hong\s?kong/i.test(all) ? "HKD" : /€|\beur\b/i.test(all) ? "EUR" : /£/.test(all) ? "GBP" : /\$/.test(all) ? "USD" : "";
  if (/\$/.test(all) && !/hk|hong/i.test(all)) notes.push("A $ sign can mean several currencies. Check the currency.");
  const lines = items.map((l) => `${l.desc.replace(/\|/g, " ")} | ${l.qty} | ${l.unit} | ${l.total}`);
  return {
    text: [
      `Vendor: ${vendor.replace(/^the\s+/i, "The ")}`,
      account || date ? `Invoice: ${[account, (date as string | null)?.replace(/-/g, "")].filter(Boolean).join("-")}` : "",
      date ? `Date: ${date}` : "", currency ? `Currency: ${currency}` : "",
      `Subtotal: ${sum.toFixed(2)}`, discounts.gt(0) ? `Discount: ${discounts.toFixed(2)}` : "", `Total: ${total}`,
      ...lines,
    ].filter(Boolean).join("\n"),
    notes: ["Read by column layout from a photo. Check every line against the bill.", ...notes],
  };
}
