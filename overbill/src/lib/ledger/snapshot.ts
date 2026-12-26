/** What a month looked like when it was signed off, so later edits, credits or payments show as a difference. */
import { D, Decimal } from "../audit/money";
import { canonical, sha256Hex } from "../state-ledger";
import type { AppState, CloseSnapshot } from "../types";
import { allPositions, exact } from "./position";

export function closeSnapshot(state: Pick<AppState, "invoices" | "credits" | "recovery">, period: string): CloseSnapshot {
  const byId = new Map(state.invoices.map((i) => [i.id, i]));
  const rows = allPositions(state).filter((p) => byId.get(p.invoiceId)!.date.startsWith(period)).sort((a, b) => a.invoiceId.localeCompare(b.invoiceId));
  const totals = [...new Set(rows.map((r) => r.currency))].sort().map((currency) => {
    const own = rows.filter((r) => r.currency === currency);
    const t = (k: "billed" | "credited" | "paid" | "outstanding") => exact(own.reduce((a, r) => a.plus(D(r[k])), new Decimal(0)));
    return { currency, bills: own.length, billed: t("billed"), credited: t("credited"), paid: t("paid"), outstanding: t("outstanding") };
  });
  return { digest: sha256Hex(canonical(rows.map((r) => [r.invoiceId, r.currency, r.billed, r.credited, r.paid, r.returned, r.outstanding]))), totals };
}

/** Plain sentences for what moved since sign-off; empty when nothing did. */
export function closeDrift(then: CloseSnapshot, now: CloseSnapshot): string[] {
  if (then.digest === now.digest) return [];
  const out: string[] = [];
  for (const currency of [...new Set([...then.totals, ...now.totals].map((t) => t.currency))].sort()) {
    const a = then.totals.find((t) => t.currency === currency), b = now.totals.find((t) => t.currency === currency);
    for (const k of ["bills", "billed", "credited", "paid", "outstanding"] as const) {
      const x = String(a?.[k] ?? 0), y = String(b?.[k] ?? 0);
      if (!D(x).eq(D(y))) out.push(`${currency} ${k}: ${x} → ${y}`);
    }
  }
  return out.length ? out : ["Individual bills changed, though the totals match."];
}
