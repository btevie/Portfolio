import { D, sum } from "@/lib/audit/money";
import type { AuditFinding } from "@/lib/types";

/** The kinds of real catch Overbill tells apart. Each is a plain-words reading of a finding the audit already produced; nothing here is scored, rolled or invented. */
export type CatchKind = "duplicate" | "price" | "tax" | "cycle" | "payee" | "math" | "dates" | "fee" | "contract" | "pattern" | "unchecked";

export interface CatchMeta { label: string; /** One calm sentence: what this kind of catch means. */ means: string }

export const CATCH_META: Record<CatchKind, CatchMeta> = {
  duplicate: { label: "Charged twice", means: "The same bill, line or amount appears more than once." },
  price: { label: "Price went up", means: "A rate or price is higher than this vendor's own history or a limit you set." },
  tax: { label: "Tax or tariff off", means: "The tax charged does not match the rule, rate or tariff that applies." },
  cycle: { label: "Billing cycle shifted", means: "The billing period, day or terms differ from earlier bills." },
  payee: { label: "Payee account changed", means: "The account to pay is new or invalid. Confirm it with the vendor before you pay." },
  dates: { label: "Dates look wrong", means: "A date on the bill is invalid, in the future, or out of order." },
  math: { label: "Sums don't add up", means: "The figures on the bill disagree when recomputed to the cent." },
  fee: { label: "Unexpected fee", means: "A charge appears that earlier bills did not have." },
  unchecked: { label: "Not fully checked", means: "Something needed to call this bill clean is missing. It is not a claim against the vendor." },
  contract: { label: "Off your contract", means: "A figure differs from a contract rate you entered." },
  pattern: { label: "Unusual pattern", means: "A statistical signal against this vendor's usual bills. Verify before disputing." },
};

/** Which kind a finding is, from its rule and its id. Order matters: the most specific signal wins. */
export function catchKind(f: Pick<AuditFinding, "id" | "ruleId">): CatchKind {
  const id = f.id;
  if (id.includes(":completeness-")) return "unchecked";
  if (id.includes("iban-swap") || id.includes("iban-mod97")) return "payee";
  if (id.includes("dp-subbundle") || id.includes("cross-vendor") || id.includes("med-dup")) return "duplicate";
  if (/reverse-charge|vat-|nl-vat9|tariff|util-tariff/.test(id)) return "tax";
  if (id.includes("cpi-excess") || id.includes("unilateral-hike") || id.includes("util-rate-shift") || id.includes("cusum") || id.includes("step-shift")) return "price";
  if (/forensic-zscore|holt|ols-ci95|pvm-tukey|tfidf-novel|binomial-rounding|forensic-round|quant-/.test(id)) return "pattern";
  switch (f.ruleId) {
    case "duplicate_invoice": case "duplicate_line": return "duplicate";
    case "price_history": return "price";
    case "tax": return "tax";
    case "dates": return /:(invalid|future|due-before-date|sequence)$/.test(id) ? "dates" : "cycle";
    case "arithmetic": return "math";
    case "unexpected_fee": return "fee";
    case "contract_rate": return "contract";
  }
}

/** Severe catches read calmly but unmistakably: no confetti, no cheer. A changed payee account, or a large price rise. */
export function isSevereCatch(f: Pick<AuditFinding, "id" | "ruleId" | "severity" | "classification">): boolean {
  const k = catchKind(f);
  return k === "payee" || (k === "price" && f.severity === "high" && f.classification === "LIKELY_ERROR");
}

export interface CatchGroup { kind: CatchKind; count: number; /** Exact decimal string, sum of amounts at stake. */ amount: string; severe: boolean; ids: string[] }

/** Counts and exact money per kind, biggest first; severe groups lead. Informational notices are left out: they are not catches. */
export function catchGroups(findings: readonly AuditFinding[]): CatchGroup[] {
  const by = new Map<CatchKind, { fs: AuditFinding[] }>();
  for (const f of findings) {
    if (f.informational) continue;
    const k = catchKind(f);
    (by.get(k) ?? by.set(k, { fs: [] }).get(k)!).fs.push(f);
  }
  return [...by.entries()].map(([kind, { fs }]) => ({
    kind, count: fs.length, amount: sum(fs.map((f) => D(f.amountAtRisk))).toFixed(2), severe: fs.some(isSevereCatch), ids: fs.map((f) => f.id),
  })).sort((a, b) => Number(b.severe) - Number(a.severe) || D(b.amount).comparedTo(D(a.amount)) || a.kind.localeCompare(b.kind));
}

export interface CatchMoment { severe: boolean; /** Exact decimal string across the given findings. */ amount: string; kinds: CatchKind[]; message: string }

/** The one moment to mark when a bill's audit lands, or null when there is no real money or payee question to report. `fmt` formats an exact decimal string. */
export function catchMoment(findings: readonly AuditFinding[], fmt: (amount: string) => string): CatchMoment | null {
  const real = findings.filter((f) => !f.informational && (D(f.amountAtRisk).gt(0) || catchKind(f) === "payee"));
  if (!real.length) return null;
  const groups = catchGroups(real);
  const amount = sum(real.map((f) => D(f.amountAtRisk))).toFixed(2);
  const severe = groups.some((g) => g.severe);
  const kinds = groups.map((g) => g.kind);
  const names = kinds.slice(0, 2).map((k) => CATCH_META[k].label.toLowerCase()).join(" and ");
  const message = severe
    ? (kinds.includes("payee") ? "Payee account changed: check it before you pay" : `${CATCH_META[kinds[0]].label}: ${fmt(amount)} to look at`)
    : D(amount).gt(0) ? `Caught ${fmt(amount)} to question: ${names}` : `Caught: ${names}`;
  return { severe, amount, kinds, message };
}
