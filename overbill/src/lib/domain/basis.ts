/** Where a sector finding's expected figure comes from. The rule id alone would call all of these a contract rate or an exact match. */
export function domainBasis(id: string): { kind: "contract" | "estimate"; label: string; detail: string } | null {
  const m = /:dom-([a-z-]+?)-line-/.exec(id);
  if (!m) return null;
  if (m[1] === "tariff" || m[1] === "tariff-group" || m[1] === "flat-tier") return { kind: "contract", label: "Your tariff", detail: "Compared with a tariff you entered. Only as right as that tariff." };
  if (m[1] === "prorate-rate") return { kind: "contract", label: "Your agreed rate", detail: "Pro-rated from a rate you entered. Only as right as that rate." };
  if (m[1] === "phantom") return { kind: "contract", label: "Your usage log", detail: "Compared with the log you entered. Only as complete as that log." };
  if (m[1] === "balance") return { kind: "contract", label: "Insurer's allowed amount", detail: "Compared with the statement figure you typed." };
  return { kind: "estimate", label: "Pattern or estimate", detail: "Based on codes, wording or earlier bills. It may be legitimate, so verify before disputing." };
}
