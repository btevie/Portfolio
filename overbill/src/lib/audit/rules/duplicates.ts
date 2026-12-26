import { quantOf } from "../quant-config";
import type { AuditFinding, Invoice } from "../../types";
import { scaled } from "../currency-scale";

const tokenCache = new WeakMap<Invoice, Set<string>>();
function lineTokenSet(inv: Invoice): Set<string> {
  const hit = tokenCache.get(inv);
  if (hit) return hit;
  const set = computeTokens(inv);
  tokenCache.set(inv, set);
  return set;
}
function computeTokens(inv: Invoice): Set<string> {
  const words = inv.lineItems
    .flatMap((l) => normalizeDescription(l.description).split(/\s+/))
    .filter((w) => w.length >= 3 && !/^\d+$/.test(w));
  return new Set(words);
}

function jaccardSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let intersection = 0;
  for (const token of a) if (b.has(token)) intersection++;
  const union = a.size + b.size - intersection;
  return union === 0 ? 0 : intersection / union;
}
import { D, formatMoney, str2 } from "../money";
import { cascadeOvercharge } from "../quant/cascade";
import { earlierSameVendor, isDuplicateCopy } from "../history";
import { groupsClash, marksOf } from "../dupes/guards";
import { billingPeriod } from "../billing-period";
import { daysBetween, invoiceNumberBase, normalizeDescription, normalizeInvoiceNumber, parseISO } from "../normalize";
import type { Rule } from "../types";
import { makeFinding } from "./util";

const TYPO_WINDOW_DAYS = 21;
const REVISION_WINDOW_DAYS = 45;

/**
 * True for the ways a number gets re-keyed: an added letter prefix or suffix, a look-alike character (O/0, I or L/1),
 * two neighbours swapped, or one doubled character. A different digit is NOT enough: that is just the next invoice.
 */
export function looksMistyped(a: string, b: string): boolean {
  if (a === b || Math.min(a.length, b.length) < 4) return false;
  if (/^\d+$/.test(a + b) && (a === b + b.slice(-1) || b === a + a.slice(-1))) return false; // 1000 then 10000 is a sequence rolling over
  const alike = (s: string) => s.replace(/o/g, "0").replace(/[il]/g, "1");
  if (alike(a) === alike(b)) return true;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  if (long.length > short.length) {
    const extra = long.length - short.length;
    if (extra <= 4 && ((long.endsWith(short) && /^[a-z]+$/.test(long.slice(0, extra))) || (long.startsWith(short) && /^[a-z]+$/.test(long.slice(short.length))))) return true;
    if (extra !== 1) return false;
    let k = 0; while (k < short.length && short[k] === long[k]) k++;
    return k > 0 && long[k] === long[k - 1] && short.slice(k) === long.slice(k + 1);
  }
  const diff = [...a].map((c, k) => (c === b[k] ? -1 : k)).filter((k) => k >= 0);
  return diff.length === 2 && diff[1] === diff[0] + 1 && a[diff[0]] === b[diff[1]] && a[diff[1]] === b[diff[0]]
    && !(diff[1] === a.length - 1 && /\d\d$/.test(a)); // swapped final digits (1012/1021) are ordinary sequence numbers
}

const t0 = (a: string, b: string): number | null => { const x = parseISO(a), y = parseISO(b); return x === null || y === null ? null : Math.abs(daysBetween(x, y)); };

const chargeRule: (inv: Parameters<Rule>[0], ctx: Parameters<Rule>[1], sameReadOut: { match?: Parameters<Rule>[0] }) => AuditFinding[] = (inv, ctx, sameReadOut) => {
  const out: AuditFinding[] = [];
  const number = normalizeInvoiceNumber(inv.number);
  const m = (v: string) => formatMoney(v, inv.currency);
  // Credit notes, cancelled bills and bills credited back in full are not charges, so nothing can duplicate them.
  const history = earlierSameVendor(inv, ctx, true).filter((o) => {
    if (o.isCredit || o.voided) return false;
    const net = ctx.baseline?.adjusted.get(o.id);
    return !(net && D(net.discounts).gte(D(o.total).plus(D(o.discounts))));
  });
  // A saved copy read from the very same file, with the same figures, is one bill saved twice. It is kept apart from a
  // suspected double charge, which needs a second, different document.
  const sameRead = inv.sourceSha256 ? history.filter((o) => o.sourceSha256 === inv.sourceSha256 && o.date === inv.date && normalizeInvoiceNumber(o.number) === number && D(o.total).eq(D(inv.total)) && o.lineItems.map((l) => l.description).join("\n") === inv.lineItems.map((l) => l.description).join("\n")) : [];
  const earlier = sameRead.length ? history.filter((o) => !sameRead.includes(o)) : history;
  sameReadOut.match = sameRead[0];

  // Missing numbers carry no identity; never treat two blank-number bills as exact duplicates.
  const exact = number ? earlier.find((o) => isDuplicateCopy(o, inv)) : undefined;
  if (exact) {
    out.push(makeFinding(inv, {
      ruleId: "duplicate_invoice", key: `exact-${exact.id}`,
      classification: "LIKELY_ERROR", severity: "high",
      title: "Exact duplicate of an invoice you already have",
      explanation: `Invoice ${inv.number} from ${inv.vendorName} has the same invoice number and the same total (${m(inv.total)}) as ${exact.number} dated ${exact.date}. Paying both would pay the same bill twice.`,
      expected: "One invoice for this charge", actual: "Two invoices with the same number and total", difference: m(inv.total),
      evidence: [`Original: ${exact.number}, ${exact.date}, ${exact.total}`, `This copy: ${inv.number}, ${inv.date}, ${inv.total}`, "Vendor, invoice number and total all match after normalisation"],
      confidence: "high",
      confidenceReason: "Vendor, invoice number and total all match exactly, so it is very unlikely to be two separate charges.",
      uncertainty: "It may be a harmless re-send of the same bill. It only costs money if both copies get paid.",
      recommendedAction: "Pay only one copy. If you've already paid both, ask the vendor for a refund or credit of the second payment.",
      amountAtRisk: str2(D(inv.total)),
    }));
    return out; // no need to also raise near-duplicates for the same pair
  }

  // All earlier bills with this number: the one with the same total matters most, not the oldest.
  const numbered = number ? earlier.filter((o) => normalizeInvoiceNumber(o.number) === number && !groupsClash(o.number, inv.number)) : [];
  const sameNumber = numbered.find((o) => D(o.total).eq(D(inv.total))) ?? numbered[numbered.length - 1];
  if (sameNumber) {
    if (D(sameNumber.total).eq(D(inv.total))) {
      // Sent again weeks later with the very same lines, and only once before: the usual way a bill gets paid twice.
      const lines = (i: typeof inv) => i.lineItems.map((l) => `${normalizeDescription(l.description)}|${D(l.total).toString()}`).sort().join("\n");
      const [a, b] = [billingPeriod(sameNumber), billingPeriod(inv)];
      const gap = t0(sameNumber.date, inv.date);
      if (numbered.length === 1 && inv.lineItems.length > 0 && lines(sameNumber) === lines(inv) && gap !== null && gap <= 60 && !(gap >= 26 && gap <= 33) && !(a && b && (a.start !== b.start || a.end !== b.end))) {
        out.push(makeFinding(inv, {
          ruleId: "duplicate_invoice", key: `resent-${sameNumber.id}`,
          classification: "REVIEW_NEEDED", severity: "medium",
          title: `Sent again ${gap} days later: same number, total and lines`,
          explanation: `${inv.vendorName} billed ${inv.number} for ${m(inv.total)} on ${sameNumber.date} and again on ${inv.date}, line for line.`,
          expected: "One bill for this charge", actual: "Two identical bills", difference: m(inv.total),
          evidence: [`Earlier: ${sameNumber.number}, ${sameNumber.date}, ${sameNumber.total}`, `This invoice: ${inv.number}, ${inv.date}, ${inv.total}`],
          confidence: "medium", confidenceReason: "Number, total and every line match.",
          uncertainty: "Some vendors reuse one number for a repeating charge.",
          recommendedAction: "Pay only one copy, or ask what the second one covers.",
          amountAtRisk: str2(D(inv.total)),
        }));
        return out;
      }
      out.push(makeFinding(inv, {
        ruleId: "duplicate_invoice", key: `reused-${sameNumber.id}`,
        classification: "REVIEW_NEEDED", severity: "low",
        title: "Invoice number and total match, but the invoice date is different",
        explanation: `${inv.vendorName} used invoice number ${inv.number} for ${m(inv.total)} on ${sameNumber.date} and ${inv.date}. Vendors sometimes reuse number sequences, so this may be a separate billing period rather than a duplicate.`,
        expected: "A unique invoice number or confirmation that this is a resend", actual: `${inv.number} on two different dates`, difference: "—",
        evidence: [`Earlier: ${sameNumber.number}, ${sameNumber.date}, ${sameNumber.total}`, `This invoice: ${inv.number}, ${inv.date}, ${inv.total}`],
        confidence: "low", confidenceReason: "The number and total match, but the dates are far enough apart that this may be a reused invoice number.",
        uncertainty: "It could still be a duplicate with an altered invoice date.",
        recommendedAction: "Check the service period and ask the vendor whether this replaces the earlier invoice.",
      }));
      return out;
    }
    out.push(makeFinding(inv, {
      ruleId: "duplicate_invoice", key: `renumbered-${sameNumber.id}`,
      classification: "REVIEW_NEEDED", severity: "medium",
      title: "Same invoice number as an earlier invoice, different total",
      explanation: `Invoice number ${inv.number} was already used by ${inv.vendorName} on ${sameNumber.date} for ${m(sameNumber.total)}. This one is ${m(inv.total)}.`,
      expected: m(sameNumber.total), actual: m(inv.total), difference: formatMoney(D(inv.total).minus(D(sameNumber.total)), inv.currency),
      evidence: [`Earlier: ${sameNumber.number}, ${sameNumber.date}, ${sameNumber.total}`, `This: ${inv.number}, ${inv.date}, ${inv.total}`],
      confidence: "medium",
      confidenceReason: "The invoice number matches, which is unusual, but the totals differ so it may be a corrected version.",
      uncertainty: "This may be an amended invoice that replaces the earlier one.",
      recommendedAction: "Ask the vendor whether this replaces the earlier invoice, and pay only the correct one.",
    }));
    return out;
  }

  const t = parseISO(inv.date);

  // Same number apart from a revision marker ("INV-500" and "INV-500-A", "INV-500 rev1"), close in date. Totals decide how it is worded.
  const base = invoiceNumberBase(inv.number);
  const revised = base && quantOf(ctx.config).duplicateWindow ? earlier.find((o) => {
    const ot = parseISO(o.date);
    const letter = /[\s._/-][a-z]$/i;
    const unrelated = letter.test(o.number) && letter.test(inv.number) && !D(o.total).eq(D(inv.total)) && ![...lineTokenSet(inv)].some((w) => lineTokenSet(o).has(w));
    return t !== null && ot !== null && !unrelated && invoiceNumberBase(o.number) === base && normalizeInvoiceNumber(o.number) !== number
      && Math.abs(daysBetween(ot, t)) <= Math.max(REVISION_WINDOW_DAYS, quantOf(ctx.config).dupDays);
  }) : undefined;
  if (revised) {
    const same = D(revised.total).eq(D(inv.total));
    const diff = D(inv.total).minus(D(revised.total));
    out.push(makeFinding(inv, {
      ruleId: "duplicate_invoice", key: `revision-${revised.id}`,
      classification: "REVIEW_NEEDED", severity: same ? "medium" : "low",
      title: same ? "Possible duplicate: same number plus a suffix, same total" : "Looks like a revised version of an earlier invoice",
      explanation: `${inv.vendorName} billed ${revised.number} on ${revised.date} (${m(revised.total)}) and ${inv.number} on ${inv.date} (${m(inv.total)}). The numbers differ only by a revision marker${same ? ", and the totals are identical, so this is probably the same bill sent again" : `, and the total moved by ${formatMoney(diff, inv.currency, { signed: true })}, so it may replace the first bill`}.`,
      expected: "One invoice for this charge", actual: same ? "Two invoices, same base number and total" : "Two versions of the same invoice number", difference: same ? m(inv.total) : formatMoney(diff.abs(), inv.currency),
      evidence: [`Other: ${revised.number}, ${revised.date}, ${revised.total}`, `This: ${inv.number}, ${inv.date}, ${inv.total}`, `Base number after dropping the suffix: ${base}`],
      confidence: same ? "medium" : "low",
      confidenceReason: same ? "Same vendor, same base number, same total and close dates: a reissue is much more likely than a new charge." : "The base number matches but the total changed, which fits a correction.",
      uncertainty: "Some vendors use a letter suffix for a genuine second bill (for example an add-on).",
      recommendedAction: same ? "Pay only one copy. Ask the vendor which number is the valid one." : "Ask the vendor to confirm the later version replaces the first, and pay only the valid one.",
      amountAtRisk: same ? str2(D(inv.total)) : "0.00",
    }));
    return out;
  }

  const near = earlier.find((o) => {
    const ot = parseISO(o.date);
    return t !== null && ot !== null && D(inv.total).gt(0) && D(o.total).eq(D(inv.total)) && quantOf(ctx.config).duplicateWindow && Math.abs(daysBetween(ot, t)) <= quantOf(ctx.config).dupDays; // window and switch from Quant & Audit Controls
  });
  if (near) {
    out.push(makeFinding(inv, {
      ruleId: "duplicate_invoice", key: `near-${near.id}`,
      classification: "REVIEW_NEEDED", severity: "medium",
      title: "Possible duplicate: same vendor, same total, nearly the same date",
      explanation: `${inv.vendorName} issued ${near.number} for ${m(near.total)} on ${near.date}, and this invoice (${inv.number}) is the same amount only ${Math.abs(daysBetween(parseISO(near.date)!, t!))} day(s) apart, under a different number.`,
      expected: "A distinct charge", actual: "Same amount within days", difference: m(inv.total),
      evidence: [`Other: ${near.number}, ${near.date}, ${near.total}`, `This: ${inv.number}, ${inv.date}, ${inv.total}`],
      confidence: "low",
      confidenceReason: "Matching amounts close together are suggestive but not conclusive; different invoice numbers suggest they could be separate bills.",
      uncertainty: "Vendors do bill identical amounts for genuinely separate work or periods.",
      recommendedAction: "Check what each invoice covers (service period, PO number) before paying both.",
      amountAtRisk: str2(D(inv.total)),
    }));
    return out;
  }

  const typo = number ? earlier.find((o) => {
    const ot = parseISO(o.date);
    return t !== null && ot !== null && D(inv.total).gt(0) && D(o.total).eq(D(inv.total)) && quantOf(ctx.config).duplicateWindow && Math.abs(daysBetween(ot, t)) <= Math.max(TYPO_WINDOW_DAYS, quantOf(ctx.config).dupDays) && looksMistyped(normalizeInvoiceNumber(o.number), number);
  }) : undefined;
  if (typo) {
    out.push(makeFinding(inv, {
      ruleId: "duplicate_invoice", key: `typo-${typo.id}`,
      classification: "REVIEW_NEEDED", severity: "medium",
      title: "Possible duplicate: same total, invoice number differs only slightly",
      explanation: `${inv.vendorName} billed ${m(inv.total)} as ${typo.number} on ${typo.date} and as ${inv.number} on ${inv.date}. The numbers differ by a prefix, a swapped or look-alike character, or one extra character.`,
      expected: "A distinct charge", actual: "Same amount under a near-identical number", difference: m(inv.total),
      evidence: [`Other: ${typo.number}, ${typo.date}, ${typo.total}`, `This: ${inv.number}, ${inv.date}, ${inv.total}`],
      confidence: "low",
      confidenceReason: "A matching total and a near-identical number suggest a re-keyed copy, but some vendors number separate bills this way.",
      uncertainty: "These may be two genuine bills.",
      recommendedAction: "Compare the service period on both before paying.",
      amountAtRisk: str2(D(inv.total)),
    }));
    return out;
  }

  if (t !== null && D(inv.total).gt(0)) {
    const myTokens = lineTokenSet(inv);
    for (const o of earlier) {
      const ot = parseISO(o.date);
      if (ot === null) continue;
      const gap = Math.abs(daysBetween(ot, t));
      if (!quantOf(ctx.config).duplicateWindow || gap > Math.max(14, quantOf(ctx.config).dupDays)) continue;

      const sim = jaccardSimilarity(myTokens, lineTokenSet(o));
      const ratio = D(o.total).gt(0) ? D(inv.total).minus(D(o.total)).abs().div(D(o.total)) : D(1);

      const marks = (i: typeof inv) => marksOf(i.lineItems.map((l) => l.description));
      if (sim >= 0.65 && ratio.lte("0.15") && marks(inv) === marks(o)) { // "week 22" and "week 23" are two jobs
        out.push(makeFinding(inv, {
          ruleId: "duplicate_invoice",
          key: `fuzzy-${o.id}`,
          classification: "REVIEW_NEEDED",
          severity: "medium",
          title: `Fuzzy near-duplicate (${Math.round(sim * 100)}% line overlap with ${o.number})`,
          explanation: `${inv.vendorName} billed ${m(o.total)} on ${o.date} (${o.number}) and ${m(inv.total)} on ${inv.date} (${inv.number}) with ${Math.round(sim * 100)}% overlapping line-item descriptions.`,
          expected: "Distinct line items or separate billing period",
          actual: `${Math.round(sim * 100)}% description overlap within ${gap} day(s)`,
          difference: m(inv.total),
          evidence: [`Earlier: ${o.number} (${o.date}) · ${m(o.total)}`, `Current: ${inv.number} (${inv.date}) · ${m(inv.total)}`, `Keyword similarity: ${Math.round(sim * 100)}%`],
          confidence: "medium",
          confidenceReason: "High line-item keyword overlap within a short window often indicates re-billed or slightly adjusted duplicate work.",
          uncertainty: "Separate deliveries or milestones with similar descriptions can legitimately occur close together.",
          recommendedAction: "Compare the underlying deliverables or PO references for both invoices before paying.",
          amountAtRisk: str2(D(inv.total)),
        }));
        break;
      }

      if (gap <= 2 && D(o.total).gt(0)) {
        const combined = D(inv.total).plus(D(o.total));
        const L500 = scaled(500, inv.currency), L1000 = scaled(1000, inv.currency); // approval-limit style thresholds, sized for the invoice currency
        const crossed500 = D(inv.total).lt(L500) && D(o.total).lt(L500) && combined.gte(L500);
        const crossed1000 = D(inv.total).lt(L1000) && D(o.total).lt(L1000) && combined.gte(L1000);
        if ((crossed500 || crossed1000) && [...myTokens].some((w) => lineTokenSet(o).has(w))) { // unrelated purchases are not one charge split
          const threshold = crossed1000 ? 1000 : 500;
          out.push(makeFinding(inv, {
            ruleId: "duplicate_invoice",
            key: `split-${o.id}`,
            classification: "REVIEW_NEEDED",
            severity: "low",
            title: `Possible split billing: two bills within ${gap} day(s) totaling ${m(str2(combined))}`,
            explanation: `${inv.vendorName} issued two separate invoices within ${gap} day(s): ${o.number} (${m(o.total)}) and ${inv.number} (${m(inv.total)}). Each below ${m(String(threshold))} but combining to ${m(str2(combined))}.`,
            expected: "Consolidated invoice or distinct purchase orders",
            actual: `Split across ${o.number} and ${inv.number}`,
            difference: m(str2(combined)),
            evidence: [`Invoice 1: ${o.number} (${o.date}) · ${m(o.total)}`, `Invoice 2: ${inv.number} (${inv.date}) · ${m(inv.total)}`, `Combined 48h total: ${m(str2(combined))}`],
            confidence: "medium",
            confidenceReason: "Multiple invoices just under common approval thresholds within 48 hours warrant a combined review.",
            uncertainty: "Two separate orders or departments can legitimately generate two invoices within 48 hours.",
            recommendedAction: "Verify that both invoices represent separate approved work rather than a single charge split into two.",
            amountAtRisk: "0.00",
          }));
          break;
        }
      }
    }
  }
  return out;
};

export const duplicateInvoiceRule: Rule = (inv, ctx) => {
  const same: { match?: Parameters<Rule>[0] } = {};
  const found = chargeRule(inv, ctx, same);
  const o = same.match;
  if (found.length || !o) return found;
  return [makeFinding(inv, {
    ruleId: "duplicate_invoice", key: `same-file-${o.id}`,
    classification: "REVIEW_NEEDED", severity: "low",
    title: "The same file is saved twice",
    explanation: `This bill and ${o.number || "an earlier bill"} dated ${o.date} were read from the same file and show the same figures. That is one bill saved twice, not two charges.`,
    expected: "One saved copy of this file", actual: "Two saved copies", difference: "—",
    evidence: [`Saved earlier: ${o.number || "(no number)"}, ${o.date}, ${o.total}`, "The SHA-256 of the two source files is identical"],
    confidence: "high", confidenceReason: "The source files are byte-for-byte the same.",
    uncertainty: "If the file itself lists this charge twice, ask the vendor about it.",
    recommendedAction: "Remove the extra copy. There is nothing to dispute with the vendor.",
  })];
};

const MONTHS = /^(jan|feb|mar|mrt|apr|may|mei|jun|jul|aug|sep|oct|okt|nov|dec)[a-z]*$/;
/** Words that tell two otherwise similar lines apart: numbers, months and one or two letter labels ("Server A", "seat 2", "March"). */
const marks = (words: string[]) => words.filter((w) => /\d/.test(w) || w.length <= 2 || MONTHS.test(w)).sort().join(" ");

/** Same code or service worded slightly differently, or repeated with another quantity, at the same unit price. */
function nearDuplicateLines(inv: Parameters<Rule>[0]) {
  const buckets = new Map<string, { line: (typeof inv.lineItems)[number]; norm: string; words: string[] }[]>();
  for (const line of inv.lineItems) {
    if (!D(line.total).gt(0)) continue;
    const key = `${line.kind}|${D(line.unitPrice).toString()}`;
    const norm = normalizeDescription(line.description);
    buckets.set(key, [...(buckets.get(key) ?? []), { line, norm, words: norm.split(/\s+/).filter(Boolean) }]);
  }
  const out: AuditFinding[] = [];
  const used = new Set<string>();
  for (const group of buckets.values()) {
    for (let i = 0; i < Math.min(group.length, 60); i++) {
      for (let j = i + 1; j < Math.min(group.length, 60); j++) {
        const a = group[i], b = group[j];
        if (used.has(a.line.id) || used.has(b.line.id)) continue;
        const sameQty = D(a.line.quantity).eq(D(b.line.quantity));
        if (a.norm === b.norm) { if (sameQty) continue; } // identical lines are the exact rule's job
        else {
          if (marks(a.words) !== marks(b.words)) continue;
          const A = new Set(a.words), B = new Set(b.words);
          const shared = [...A].filter((w) => B.has(w)).length;
          if (shared < 2 || shared / (A.size + B.size - shared) < 0.66) continue;
        }
        used.add(b.line.id);
        out.push(makeFinding(inv, {
          ruleId: "duplicate_line", key: `similar-${a.line.id}-${b.line.id}`,
          classification: "REVIEW_NEEDED", severity: "low",
          title: a.norm === b.norm ? `"${a.line.description}" appears twice with different quantities` : `Two very similar lines: "${a.line.description}" and "${b.line.description}"`,
          explanation: "These lines share a unit price and nearly the same description. They may be one service billed twice.",
          expected: "Two clearly different services", actual: "Two near-identical lines", difference: formatMoney(b.line.total, inv.currency),
          evidence: [a.line, b.line].map((l) => `${l.description}: ${l.quantity} × ${l.unitPrice} = ${l.total}`),
          confidence: "low", confidenceReason: "The wording or quantity differs, so this is weaker evidence than an identical repeat.",
          uncertainty: "They may cover different dates, people or locations.",
          recommendedAction: "Ask the vendor what each of the two lines covers.",
        }));
      }
    }
  }
  return out;
}

export const duplicateLineRule: Rule = (inv) => {
  const groups = new Map<string, typeof inv.lineItems>();
  for (const l of inv.lineItems) {
    if (D(l.total).isZero()) continue;
    const key = `${l.kind}|${normalizeDescription(l.description)}|${D(l.quantity).toString()}|${D(l.unitPrice).toString()}`;
    groups.set(key, [...(groups.get(key) ?? []), l]);
  }
  const out: AuditFinding[] = [];
  for (const all of groups.values()) {
    if (all.length < 2) continue;
    // A minus line for the same service cancels one of the repeats.
    const back = inv.lineItems.filter((l) => D(l.total).lt(0) && D(l.total).plus(D(all[0].total)).isZero() && normalizeDescription(l.description).includes(normalizeDescription(all[0].description))).length;
    const lines = D(all[0].total).gt(0) ? all.slice(0, all.length - back) : all;
    if (lines.length < 2) continue;
    const extra = lines.slice(1).reduce((a, l) => a.plus(D(l.total)), D(0));
    out.push(makeFinding(inv, {
      ruleId: "duplicate_line", key: `line-${lines[0].id}`,
      classification: "REVIEW_NEEDED", severity: "medium",
      title: `"${lines[0].description}" is billed ${lines.length} times, identically`,
      explanation: `${lines.length} lines share the same description, quantity (${lines[0].quantity}) and unit price (${lines[0].unitPrice}). These are identical.`,
      expected: "One line (or distinct quantities/prices)", actual: `${lines.length} identical lines`, difference: formatMoney(extra, inv.currency),
      evidence: lines.map((l) => `${l.description}: ${l.quantity} × ${l.unitPrice} = ${l.total}`),
      confidence: "medium",
      confidenceReason: "Identical description, quantity and price is a common double-entry pattern, but invoices can legitimately repeat a line.",
      uncertainty: "The repeated line may cover separate periods or locations that the description doesn't distinguish.",
      recommendedAction: "Ask the vendor what each repeated line covers.",
      amountAtRisk: str2(lines.slice(1).reduce((a, l) => a.plus(cascadeOvercharge(inv, l.total, l.taxRate).total), D(0))), // with the tax and percentage fees it drags along
    }));
  }
  return [...out, ...nearDuplicateLines(inv)];
};
