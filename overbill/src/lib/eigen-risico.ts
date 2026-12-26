import { D, formatMoney } from "./audit/money";
import { EIGEN_RISICO_DATA, lookupYear } from "./rules-data";
import type { Invoice, MedicalPlan } from "./types";

/** The mandatory Dutch deductible (verplicht eigen risico) for basic health insurance. Check the current year's amount on rijksoverheid.nl. */
export const EIGEN_RISICO = EIGEN_RISICO_DATA[EIGEN_RISICO_DATA.length - 1].amountEur;

/** Deductible for a calendar year, with `stale` true when we hold no figure for that year (the latest known one is returned, flagged). */
export function eigenRisicoForYear(year: number): { amount: string; stale: boolean } {
  const { entry, stale } = lookupYear(EIGEN_RISICO_DATA, year);
  return { amount: entry?.amountEur ?? EIGEN_RISICO, stale: entry === null || stale };
}

const ER_LINE = /eigen\s*risico/i;
/** Care that is paid from basic insurance WITHOUT touching the eigen risico (huisartsenzorg, verloskundige zorg, kraamzorg, wijkverpleging, POH-GGZ). */
const EXEMPT = /\b(huisarts\w*|consult\s+huisarts|inschrijftarief|poh[- ]?ggz|verloskund\w*|kraamzorg|wijkverpleg\w*|wijkverpleeg\w*)\b/i;

/** Eigen risico the bill itself says it charged: lines named "eigen risico". */
export function eigenRisicoCharged(inv: Invoice): number {
  return inv.lineItems.filter((l) => ER_LINE.test(l.description)).reduce((t, l) => t.plus(D(l.total || 0)), D(0)).toNumber();
}

const isMedicalEur = (i: Invoice) => i.medical === true && i.currency === "EUR" && !i.isCredit && !i.voided;
/** The same bill uploaded twice must not count twice. */
const dedupe = (list: Invoice[]) => [...new Map(list.map((i) => [`${i.vendorName.toLowerCase()}|${i.number.toLowerCase()}`, i])).values()];

/** Eigen risico charged in each past month, from the first medical bill to last month, quiet months as 0 (at most 24). */
export function eigenRisicoMonths(all: Invoice[], today: string): number[] {
  const index = (d: string) => Number(d.slice(0, 4)) * 12 + Number(d.slice(5, 7)) - 1;
  const past = dedupe(all.filter((i) => isMedicalEur(i) && index(i.date) < index(today)));
  if (!past.length) return [];
  const last = index(today) - 1, first = Math.max(Math.min(...past.map((i) => index(i.date))), last - 23);
  return Array.from({ length: last - first + 1 }, (_, k) => past.filter((i) => index(i.date) === first + k).reduce((t, i) => t + eigenRisicoCharged(i), 0));
}

/**
 * Questions to ask about the eigen risico on one zorgnota or declaratieoverzicht. Nothing is decided: every line is a prompt
 * to check with the zorgverzekeraar. `plan` holds the remaining eigen risico the person entered (deductible minus met).
 */
export function eigenRisicoQuestions(inv: Invoice, all: Invoice[], plan: MedicalPlan | undefined): string[] {
  if (inv.currency !== "EUR") return [];
  const out: string[] = [];
  const m = (n: number | string) => formatMoney(String(n), "EUR");
  const charged = eigenRisicoCharged(inv);
  const invYear = Number(inv.date.slice(0, 4));
  const statutory = eigenRisicoForYear(invYear);
  const limit = plan?.deductible && plan.currency === "EUR" ? Number(plan.deductible) : Number(statutory.amount);
  if (statutory.stale && !(plan?.deductible && plan.currency === "EUR")) out.push(`Overbill has no verified eigen risico amount for ${invYear}; the ${m(statutory.amount)} used here is an older year's figure. Check the current amount on rijksoverheid.nl before relying on the yearly-maximum checks.`);
  const left = plan?.deductible && plan.currency === "EUR" ? Math.max(0, limit - Number(plan.deductibleMet || 0)) : null;

  if (charged > 0 && left !== null) {
    if (charged - left > 0.005) out.push(`This bill takes ${m(charged.toFixed(2))} as eigen risico, but by your figures only ${m(left.toFixed(2))} was left (if you entered them before this bill arrived). Ask the insurer why ${m((charged - left).toFixed(2))} more was applied.`);
    else out.push(`Eigen risico on this bill: ${m(charged.toFixed(2))}. After it, about ${m((left - charged).toFixed(2))} of your ${m(limit)} should be left.`);
  }

  // Several bills in the same year together asking for more than the yearly maximum = counted twice somewhere.
  const year = inv.date.slice(0, 4);
  const sameYear = dedupe(all.filter((i) => isMedicalEur(i) && i.date.startsWith(year)));
  const sum = sameYear.reduce((t, i) => t.plus(eigenRisicoCharged(i)), D(0)).toNumber();
  if (sum - limit > 0.005 && charged > 0) {
    const who = sameYear.filter((i) => eigenRisicoCharged(i) > 0).map((i) => `${i.vendorName} ${m(eigenRisicoCharged(i).toFixed(2))}`).join(", ");
    out.push(`Your ${year} bills take ${m(sum.toFixed(2))} of eigen risico in total (${who}), more than the ${m(limit)} yearly maximum. One insurer may have counted it twice: ask for ${m((sum - limit).toFixed(2))} back.`);
  }

  const exempt = inv.lineItems.filter((l) => EXEMPT.test(l.description));
  if (exempt.length && charged > 0) out.push(`Care like ${exempt.map((l) => `"${l.description}"`).join(", ")} is normally covered by basic insurance without eigen risico. Ask why it was charged to it.`);
  return out;
}

/** What to store when the person enters only their remaining eigen risico. */
export function planFromRemaining(remaining: string, today: string, year: number): MedicalPlan | null {
  const r = Number(remaining.replace(",", "."));
  if (!Number.isFinite(r) || r < 0 || r > Number(EIGEN_RISICO)) return null;
  return { year, currency: "EUR", deductible: EIGEN_RISICO, deductibleMet: D(EIGEN_RISICO).minus(D(r.toFixed(2))).toFixed(2), asOf: today };
}
