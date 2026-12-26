/**
 * Four-way residuals in integer minor units, each named and classified. Built on `totalProof` (which already splits the gap exactly), so the
 * arithmetic lives in one place; this adds the question a reviewer actually asks: is this difference rounding, or is it money?
 *   line      stated line totals vs quantity × unit price (each rounded once)
 *   subtotal  stated subtotal vs the sum of the item lines
 *   tax       stated tax vs the tax the rates give. Two honest methods exist (per rate group, or per line on a Hamilton-allocated discount); a stated figure between them is rounding
 *   grand     stated total vs subtotal − discounts + fees + tax
 * Sign: positive means the document is higher than its own inputs support.
 */
import { binomialUpperTailP } from "../audit/rounding-bias";
import type { Invoice } from "../types";
import { hamilton } from "./alloc";
import { proveLine } from "./line-math";
import { exact, fromMinor, mulMinor, toMinor } from "./minor";
import { totalProof } from "./total-proof";

const ZERO = BigInt(0), ONE = BigInt(1);
const abs = (n: bigint) => (n < ZERO ? -n : n);

export type Cause = "exact" | "rounding" | "systematic_bias" | "overcharge" | "undercharge" | "unchecked";
export interface Residual { amount: string; cause: Cause; /** The largest figure that would still count as rounding. */ allowed: string }
export interface DriftReport { verdict: "none" | "rounding" | "systematic_bias"; up: number; down: number; /** Net of the drift events (minor units, as a decimal string). */ net: string; /** One-sided exact binomial p for the more common direction; 1 when there are too few events to say. */ p: number }
export const MIN_BIAS_EVENTS = 8, BIAS_P = 0.01;

/** Sub-minor drift events (each one minor unit or less, signed). Rounding unless one direction dominates beyond chance. */
export function classifyDrift(events: readonly bigint[], currency: string): DriftReport {
  let up = 0, down = 0, net = ZERO;
  for (const e of events) { if (e > ZERO) up++; else if (e < ZERO) down++; net += e; }
  const n = up + down, p = n >= MIN_BIAS_EVENTS ? binomialUpperTailP(n, Math.max(up, down)) : 1;
  return { verdict: n === 0 ? "none" : p < BIAS_P ? "systematic_bias" : "rounding", up, down, net: fromMinor(net, currency), p };
}

export interface FourWay {
  currency: string;
  line: Residual & { drift: DriftReport; /** Sum of line differences larger than one minor unit. */ real: string };
  subtotal: Residual; tax: Residual; grand: Residual;
  /** Stated fees that are not the fee lines. Kept so the five parts add up to `gap`. */
  fee: string;
  /** stated − expected, the whole difference. line + subtotal + fee + tax + grand. */
  gap: string;
  verdict: "exact" | "rounding" | "systematic_bias" | "real_difference";
}

/** a / b rounded half away from zero, b > 0. */
const roundDiv = (a: bigint, b: bigint): bigint => { const q = (abs(a) * BigInt(2) + b) / (b * BigInt(2)); return a < ZERO ? -q : q; };

/** Tax computed line by line on discount-allocated bases (Hamilton), each line rounded once. Null when a rate is missing. */
function perLineTax(inv: Invoice): bigint | null {
  const cur = inv.currency, ext = inv.lineItems.map((l) => mulMinor(l.quantity, l.unitPrice, cur));
  const shares = hamilton(toMinor(inv.discounts, cur), ext);
  if (!shares) return toMinor(inv.discounts, cur) === ZERO ? perLineTaxWith(inv, ext, ext.map(() => ZERO)) : null;
  return perLineTaxWith(inv, ext, shares);
}
function perLineTaxWith(inv: Invoice, ext: bigint[], shares: bigint[]): bigint | null {
  let sum = ZERO;
  for (let i = 0; i < ext.length; i++) {
    const rate = inv.lineItems[i].taxRate ?? inv.taxRate;
    if (rate === undefined || rate === "") return null;
    const [r, places] = exact(rate);
    sum += roundDiv((ext[i] - shares[i]) * r, BigInt(100) * BigInt(10) ** BigInt(places));
  }
  return sum;
}

const named = (cur: string, n: bigint, allowed: bigint, over: Cause = "overcharge", under: Cause = "undercharge"): Residual => ({
  amount: fromMinor(n, cur), allowed: fromMinor(allowed, cur), cause: n === ZERO ? "exact" : abs(n) <= allowed ? "rounding" : n > ZERO ? over : under,
});

export function fourWay(inv: Invoice): FourWay | null {
  const proof = totalProof(inv);
  if (!proof) return null;
  const cur = inv.currency, step = (k: string) => toMinor(proof.steps.find((s) => s.key === k)?.amount ?? "0", cur);

  // line: each line's own difference. One minor unit either way is how two systems round the same product; more than that is a figure that does not follow from its inputs.
  const events: bigint[] = [];
  let real = ZERO, realOver = false, realUnder = false;
  for (const l of inv.lineItems) {
    if (l.kind !== "item" && l.kind !== "fee") continue;
    const d = toMinor(proveLine(l, cur).delta, cur);
    if (abs(d) > ONE) { real += d; if (d > ZERO) realOver = true; else realUnder = true; } else if (d !== ZERO) events.push(d);
  }
  const drift = classifyDrift(events, cur), lineAmount = step("lines");
  const lineCause: Cause = realOver ? "overcharge" : realUnder ? "undercharge" : drift.verdict === "systematic_bias" ? "systematic_bias" : lineAmount === ZERO && !events.length ? "exact" : events.length ? "rounding" : "exact";
  const line = { amount: fromMinor(lineAmount, cur), allowed: fromMinor(ONE * BigInt(events.length), cur), cause: lineCause, drift, real: fromMinor(real, cur) };

  const subtotal = named(cur, step("subtotal"), ZERO);

  let tax: Residual;
  if (!proof.taxChecked) tax = { amount: fromMinor(ZERO, cur), allowed: fromMinor(ZERO, cur), cause: "unchecked" };
  else {
    const stated = toMinor(inv.taxAmount, cur), group = stated - step("tax"), alt = perLineTax(inv);
    const lo = alt === null || group < alt ? group : alt, hi = alt === null || group > alt ? group : alt;
    // Stated tax anywhere between the two methods, or one minor unit beyond either, is rounding.
    const r = stated - group, inBand = stated >= lo - ONE && stated <= hi + ONE;
    tax = { amount: fromMinor(r, cur), allowed: fromMinor(hi - lo + ONE, cur), cause: r === ZERO ? "exact" : inBand ? "rounding" : r > ZERO ? "overcharge" : "undercharge" };
  }

  const grand = named(cur, step("footing"), ONE);
  const fee = step("fees");
  const causes = [line.cause, subtotal.cause, tax.cause, grand.cause];
  const verdict: FourWay["verdict"] = causes.some((c) => c === "overcharge" || c === "undercharge") || fee !== ZERO ? "real_difference"
    : causes.includes("systematic_bias") ? "systematic_bias" : causes.includes("rounding") ? "rounding" : "exact";
  return { currency: cur, line, subtotal, tax, grand, fee: fromMinor(fee, cur), gap: proof.gap, verdict };
}

/* ---------- named causes that add up to the whole difference ---------- */

export type GapCause = "line" | "subtotal" | "fee" | "tax" | "allocation" | "footing" | "fx_spread";
export interface GapPart {
  cause: GapCause; /** Signed, in the bill's currency. Positive means the document is higher than its own inputs support. */ amount: string;
  /** rounding: within the allowance; method: two valid ways of splitting a discount disagree; real: money that does not follow from the inputs. */
  kind: "rounding" | "method" | "real"; why: string;
}
export interface GapExplanation {
  currency: string; /** Σ parts, exact. */ gap: string; parts: GapPart[];
  /** The part of `gap` that is not rounding or method, as an absolute amount. What a reviewer actually has to chase. */ real: string; balanced: boolean;
}

const WHY: Record<GapCause, string> = {
  line: "A line total is not its quantity × unit price.",
  subtotal: "The stated subtotal is not the sum of the lines.",
  fee: "Stated fees are not the fee lines.",
  tax: "Stated tax is not what the tax rates give.",
  allocation: "Tax differs because the discount can be spread over the lines in two valid ways (by rate group, or line by line).",
  footing: "The total is not its own subtotal, discounts, fees and tax added up.",
  fx_spread: "The vendor converted at a rate different from the reference rate you recorded.",
};

/**
 * The whole difference between the stated total and what the bill's own inputs give, split into named causes that add up to it exactly (integer minor units).
 * `allocation` is the part of the tax difference that exists only because a discount can be spread two valid ways. `fx_spread` is the vendor's conversion
 * against the reference rate, when the person recorded both; it sits on top of the arithmetic gap, because a bill can add up perfectly and still be converted at a poor rate.
 */
export function explainGap(inv: Invoice): GapExplanation | null {
  const proof = totalProof(inv);
  if (!proof) return null;
  const cur = inv.currency, step = (k: string) => toMinor(proof.steps.find((s) => s.key === k)?.amount ?? "0", cur);
  const parts: GapPart[] = [];
  const push = (cause: GapCause, n: bigint, kind: GapPart["kind"]) => { if (n !== ZERO) parts.push({ cause, amount: fromMinor(n, cur), kind, why: WHY[cause] }); };

  const lineN = step("lines");
  push("line", lineN, abs(lineN) <= BigInt(inv.lineItems.length) && inv.lineItems.every((l) => abs(toMinor(proveLine(l, cur).delta, cur)) <= ONE) ? "rounding" : "real");
  const subN = step("subtotal");
  push("subtotal", subN, abs(subN) <= ONE ? "rounding" : "real");
  push("fee", step("fees"), "real");

  if (proof.taxChecked) {
    const stated = toMinor(inv.taxAmount, cur), group = stated - step("tax"), alt = perLineTax(inv);
    const r = stated - group, a = alt === null ? ZERO : alt - group;
    // The allocation share is the part of the tax difference that lies between the two valid methods; anything past the second method is left on `tax`.
    const alloc = a !== ZERO && r !== ZERO && (r > ZERO) === (a > ZERO) ? (abs(r) <= abs(a) ? r : a) : ZERO;
    const rest = r - alloc;
    push("allocation", alloc, "method");
    push("tax", rest, abs(rest) <= ONE ? "rounding" : "real");
  }
  const footN = step("footing");
  push("footing", footN, abs(footN) <= ONE ? "rounding" : "real");

  const fc = inv.fxCharged;
  if (fc?.refRate && fc.from !== cur) {
    const spread = mulMinor(fc.amount, fc.rate, cur) - mulMinor(fc.amount, fc.refRate, cur);
    push("fx_spread", spread, "real");
  }
  const minor = (p: GapPart) => toMinor(p.amount, cur);
  const sum = parts.reduce((t, p) => t + minor(p), ZERO), arithmetic = parts.filter((p) => p.cause !== "fx_spread").reduce((t, p) => t + minor(p), ZERO);
  const real = parts.filter((p) => p.kind === "real").reduce((t, p) => t + abs(minor(p)), ZERO);
  return { currency: cur, gap: fromMinor(sum, cur), parts, real: fromMinor(real, cur), balanced: arithmetic === toMinor(proof.gap, cur) };
}
