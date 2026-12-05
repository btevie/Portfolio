import { domainBasis } from "./domain/basis";
import type { AuditFinding } from "./types";

export type BadgeTone = "ok" | "info" | "warn" | "neutral";
export interface ForensicBadge { label: string; tone: BadgeTone; hint: string }

/** Which technique produced a finding, in plain words. `null` when we have nothing more specific than the rule name. */
export function forensicBadge(f: AuditFinding): ForensicBadge | null {
  const id = f.id;
  const sector = domainBasis(id);
  if (sector) return { label: sector.label, tone: sector.kind === "contract" ? "info" : "neutral", hint: sector.detail };
  const sigma = /([0-9]+(?:\.[0-9]+)?)\s*σ/.exec(f.title)?.[1];
  if (id.includes("forensic-zscore")) return { label: `${sigma ?? "3+"}σ statistical outlier`, tone: "warn", hint: "Far outside this vendor's normal variation (z-score)." };
  if (id.includes("nl-bik-staffel") || id.includes("nl-wki")) return { label: "Dutch BIK law cap", tone: "info", hint: "Collection fees are capped by the Dutch statutory sliding scale." };
  if (id.includes("cpi-excess")) return { label: "Above CBS inflation", tone: "info", hint: "Increase beats the official CPI figure." };
  if (id.includes("reverse-charge")) return { label: "EU reverse-charge rule", tone: "info", hint: "Cross-border B2B supplies are normally billed at 0% VAT." };
  if (id.includes("nl-vat9")) return { label: "Dutch 9% VAT rule", tone: "info", hint: "Reduced-rate goods billed at 21%." };
  if (id.includes("iban-mod97")) return { label: "IBAN checksum fail", tone: "warn", hint: "The account number fails the mod-97 check." };
  if (id.includes("iban-swap")) return { label: "Payee account changed", tone: "warn", hint: "The IBAN differs from earlier invoices." };
  if (id.includes("cusum")) return { label: "CUSUM drift detected", tone: "warn", hint: "Small rises added up to a lasting shift (cumulative-sum test)." };
  if (id.includes("holt")) return { label: "Seasonal forecast breach", tone: "warn", hint: "Outside the seasonal forecast for this vendor." };
  if (id.includes("ols-ci95")) return { label: "Outside 95% forecast band", tone: "warn", hint: "Outside the trend line's 95% confidence interval." };
  if (id.includes("pvm-tukey")) return { label: "Tukey price outlier", tone: "warn", hint: "Unit price is outside the usual range for this item." };
  if (id.includes("dp-subbundle")) return { label: "Exact subset-sum proof", tone: "ok", hint: "These lines add up exactly to another charge, which suggests double billing." };
  if (id.includes("tfidf-novel")) return { label: "Never-seen wording", tone: "neutral", hint: "This line's wording is unlike anything billed before." };
  if (id.includes("binomial-rounding-bias")) return { label: "Rounding bias", tone: "warn", hint: "Rounding always goes in the vendor's favour, which is statistically unlikely." };
  if (id.includes("early-pay")) return { label: "Early-pay maths", tone: "info", hint: "The early-payment discount is worth more than it looks." };
  if (id.includes("cross-vendor")) return { label: "Cross-vendor match", tone: "neutral", hint: "Same charge appears from another vendor." };
  if (id.includes("forensic-round")) return { label: "Round-number flag", tone: "neutral", hint: "An exact round figure among calculated amounts." };
  switch (f.ruleId) {
    case "arithmetic": case "tax": return { label: "Exact math proof", tone: "ok", hint: "Recomputed with exact decimal arithmetic. No estimation involved." };
    case "duplicate_invoice": case "duplicate_line": return { label: "Exact match", tone: "ok", hint: "Identical vendor, figures and wording." };
    case "price_history": return id.includes(":cap") ? { label: "Your contract cap", tone: "info", hint: "Measured against a limit you entered." } : { label: "History comparison", tone: "neutral", hint: "Compared with this vendor's earlier invoices." };
    case "contract_rate": return { label: "Your contract rate", tone: "info", hint: "Measured against a rate you entered." };
    case "unexpected_fee": return { label: "New fee", tone: "neutral", hint: "A fee that never appeared on earlier invoices." };
    default: return null;
  }
}

/** First amount in a formatted money string ("€1,234.50", "-€5.00", "EUR 82.00"), as a number; null if none. */
function amountIn(s: string): number | null {
  const t = s.replace(/\s/g, "");
  const m = /\d[\d,]*(?:\.\d+)?/.exec(t);
  if (!m) return null;
  const n = Number(m[0].replace(/,/g, ""));
  if (!Number.isFinite(n)) return null;
  // A minus can sit before the number or before the currency symbol ("-€5.00", "€-5.00", "(€5.00)").
  const negative = /-[^\d-]{0,3}\d/.test(t) || /^\([^\d]{0,3}\d/.test(t);
  return negative ? -n : n;
}

export interface MathTrail { usual: number; billed: number; usualLabel: string; billedLabel: string; pct: number | null }

/** The two figures behind a finding for a comparison bar, or null when they are not both plain amounts. */
export function mathTrail(f: AuditFinding): MathTrail | null {
  if (f.ruleId === "dates" || f.ruleId === "unexpected_fee") return null;
  const usual = amountIn(f.expected), billed = amountIn(f.actual);
  if (usual === null || billed === null || usual < 0 || billed < 0 || (usual === 0 && billed === 0)) return null;
  const sector = domainBasis(f.id);
  const usualLabel = sector ? (sector.kind === "contract" ? sector.label : "Should be") : f.ruleId === "price_history" ? "Usual" : f.ruleId === "contract_rate" ? "Contract" : "Should be";
  return { usual, billed, usualLabel, billedLabel: "This bill", pct: usual > 0 ? ((billed - usual) / usual) * 100 : null };
}
