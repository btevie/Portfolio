import type { AuditFinding, Invoice } from "../types";
import { scaled } from "./currency-scale";
import { priorInvoices } from "./history";
import { isSummaryOnly } from "./input-detail";
import { D, formatMoney } from "./money";
import { normalizeDescription } from "./normalize";
import type { AuditContext } from "./types";
import { makeFinding, taxFactor, withTax } from "./rules/util";

const FEATURES = new Map<string, string[]>();
function extractFeatures(raw: string): string[] {
  let hit = FEATURES.get(raw);
  if (!hit) {
    if (FEATURES.size >= 20_000) FEATURES.clear();
    FEATURES.set(raw, (hit = readFeatures(raw)));
  }
  return hit;
}

function readFeatures(raw: string): string[] {
  const clean = normalizeDescription(raw)
    .replace(/\b\d{1,4}[-/]\d{1,2}[-/]\d{1,4}\b/g, "") // strip dates
    .replace(/\b\d+\b/g, "") // strip standalone numbers
    .trim();
  if (!clean) return [];

  const words = clean.split(/\s+/).filter((w) => w.length >= 3);
  const grams: string[] = [...words];
  const padded = `_${clean.replace(/\s+/g, "_")}_`;
  for (let i = 0; i <= padded.length - 3; i++) {
    grams.push(`g:${padded.slice(i, i + 3)}`);
  }
  return grams;
}

function buildTfVector(features: string[], idf: Map<string, number>): Map<string, number> {
  const tf = new Map<string, number>();
  for (const f of features) tf.set(f, (tf.get(f) ?? 0) + 1);
  const vec = new Map<string, number>();
  for (const [term, count] of tf.entries()) {
    const w = (1 + Math.log(count)) * (idf.get(term) ?? 1.5);
    vec.set(term, w);
  }
  return vec;
}

const normOf = (v: Map<string, number>) => { let n = 0; for (const x of v.values()) n += x * x; return Math.sqrt(n); };

/** Cosine similarity with both norms supplied by the caller (each history vector's norm is computed once, not once per line). */
function cosineSimilarity(a: Map<string, number>, normA: number, b: Map<string, number>, normB: number): number {
  const denom = normA * normB;
  if (a.size === 0 || b.size === 0 || denom === 0) return 0;
  const [small, big] = a.size <= b.size ? [a, b] : [b, a];
  let dot = 0;
  for (const [term, v] of small) { const w = big.get(term); if (w !== undefined) dot += v * w; }
  return dot / denom;
}

const NOVEL_BELOW = 0.12;

export function semanticNoveltyFindings(inv: Invoice, ctx: AuditContext): AuditFinding[] {
  const prior = priorInvoices(inv, ctx).filter((p) => !isSummaryOnly(p));
  if (prior.length < 3 || ctx.vendor?.billing === "variable") return [];

  // A label billed before word for word has similarity 1, so only other labels need the vector comparison below.
  const seen = new Set(prior.flatMap((p) => p.lineItems.map((l) => l.description)));
  const candidates = inv.lineItems.filter((l) => !seen.has(l.description) && D(l.total).gte(scaled(10, inv.currency)) && extractFeatures(l.description).length >= 4);
  if (!candidates.length) return [];

  // Build corpus of historical line descriptions for this vendor
  const docs = prior.flatMap((p) => p.lineItems.map((l) => extractFeatures(l.description))).filter((f) => f.length > 0);
  if (docs.length < 4) return [];

  const df = new Map<string, number>();
  for (const doc of docs) {
    for (const term of new Set(doc)) df.set(term, (df.get(term) ?? 0) + 1);
  }

  const nDocs = docs.length;
  const idf = new Map<string, number>();
  for (const [term, count] of df.entries()) {
    idf.set(term, Math.log((nDocs + 1) / (count + 1)) + 1);
  }

  const histVectors = docs.map((doc) => { const vec = buildTfVector(doc, idf); return { vec, norm: normOf(vec) }; });
  const out: AuditFinding[] = [];
  const m = (v: string) => formatMoney(v, inv.currency);

  for (const line of candidates) {
    const amt = D(line.total); // trivial amounts under 10.00 and very short labels were left out above
    const feats = extractFeatures(line.description);

    const lineVec = buildTfVector(feats, idf);
    const lineNorm = normOf(lineVec);
    let maxSim = 0;
    for (const hv of histVectors) {
      const sim = cosineSimilarity(lineVec, lineNorm, hv.vec, hv.norm);
      if (sim > maxSim) maxSim = sim;
      if (maxSim >= NOVEL_BELOW) break; // familiar: the exact figure is only reported for novel lines
    }

    // If max cosine similarity against all historical lines from this vendor is < 0.12, it is lexically alien
    if (maxSim < NOVEL_BELOW) {
      const noveltyPct = Math.round((1 - maxSim) * 100);
      out.push(
        makeFinding(inv, {
          ruleId: "unexpected_fee",
          key: `tfidf-novel-${line.id}`,
          classification: "REVIEW_NEEDED",
          severity: amt.gte(scaled(75, inv.currency)) ? "medium" : "low",
          title: `Unfamiliar charge label (${noveltyPct}% lexical novelty vs ${inv.vendorName}'s history)`,
          explanation: `"${line.description}" (${m(line.total)}) shares almost no word or character-trigram overlap (${Math.round(maxSim * 100)}% cosine similarity) with any of the ${docs.length} line items ${inv.vendorName} has billed previously.`,
          expected: `Known service/product vocabulary from ${inv.vendorName}`,
          actual: `"${line.description}" (${m(line.total)})`,
          difference: formatMoney(line.total, inv.currency, { signed: true }),
          evidence: [
            `TF-IDF + character trigram cosine similarity: ${Math.round(maxSim * 100)}% (${noveltyPct}% novel)`,
            `Compared against ${docs.length} historical lines across ${prior.length} earlier invoices`,
          ],
          confidence: "medium",
          confidenceReason: "Vector-space TF-IDF and character n-gram comparison against this vendor's historical billing vocabulary.",
          uncertainty: "A legitimate one-off service, renamed SKU, or new product add-on will also score high on lexical novelty.",
          recommendedAction: "Confirm that you ordered or approved this new line item before paying.",
          amountAtRisk: withTax(amt, taxFactor(inv, line.taxRate)),
        })
      );
    }
  }

  return out;
}
