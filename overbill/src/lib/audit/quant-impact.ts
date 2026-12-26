import type { AppState, Classification } from "../types";
import { baselinePolicy } from "../credits";
import { auditAllUncached } from "../data/selectors";
import { normalizeQuant, type QuantSettings } from "./quant-config";

export interface Impact {
  /** Bills audited. */
  bills: number;
  /** Bills whose verdict would change at all. */
  changed: number;
  /** Bills that would become, or stop being, each verdict. */
  likelyError: { into: number; out: number };
  review: { into: number; out: number };
  /** Up to a few of the bills that move, so the person can see which. */
  examples: { id: string; from: Classification; to: Classification }[];
}

/**
 * "What-if": how many existing bills change verdict if `draft` replaced the saved Quant & Audit Controls. It audits the same bills twice
 * with the real engine, so the preview and the result after saving can never disagree. Nothing is stored.
 */
export function previewImpact(state: AppState, draft: QuantSettings, sensitivity: AppState["settings"]["sensitivity"] = state.settings.sensitivity, asOf?: string): Impact {
  const withQuant = (q: QuantSettings | undefined, sens = state.settings.sensitivity): AppState => ({ ...state, settings: { ...state.settings, sensitivity: sens, quant: q ? normalizeQuant(q) : undefined } });
  const run = (s: AppState) => auditAllUncached(s, baselinePolicy(s), asOf);
  const now = run(withQuant(state.settings.quant)), next = run(withQuant(draft, sensitivity));
  const out: Impact = { bills: 0, changed: 0, likelyError: { into: 0, out: 0 }, review: { into: 0, out: 0 }, examples: [] };
  for (const inv of state.invoices) {
    const a = now[inv.id], b = next[inv.id];
    if (!a || !b || inv.isCredit) continue;
    out.bills++;
    if (a.classification === b.classification) continue;
    out.changed++;
    if (b.classification === "LIKELY_ERROR") out.likelyError.into++; else if (a.classification === "LIKELY_ERROR") out.likelyError.out++;
    if (b.classification === "REVIEW_NEEDED") out.review.into++; else if (a.classification === "REVIEW_NEEDED") out.review.out++;
    if (out.examples.length < 5) out.examples.push({ id: inv.id, from: a.classification, to: b.classification });
  }
  return out;
}
