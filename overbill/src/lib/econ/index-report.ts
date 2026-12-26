import type { Audits } from "../data/selectors";
import { isSimulated } from "../evidence";
import type { AppState, RuleId } from "../types";
import { vendorCategory } from "../vendor-category";

/**
 * Opt-in error statistics for a sector report. Counts only: no names, amounts, ids or dates beyond the quarter. Nothing is sent
 * anywhere; the person downloads the file and decides what to do with it. Medical bills are left out entirely.
 */
export const MIN_BILLS_PER_CELL = 5;
export interface Cell { quarter: string; sector: string; bills: number; flagged: number; byCheck: Partial<Record<RuleId, number>> }
export interface Contribution { format: "overbill-index-1"; cells: Cell[] }

export function contribution(state: AppState, audits: Audits): Contribution {
  const vendors = new Map(state.vendors.map((v) => [v.id, v]));
  const cells = new Map<string, Cell>();
  for (const i of state.invoices) {
    if (i.source !== "upload" || i.isCredit || i.voided || i.medical || i.extraction === "mock" || isSimulated(i) || !/^\d{4}-\d{2}/.test(i.date)) continue;
    const vendor = vendors.get(i.vendorId);
    const sector = vendor ? vendorCategory(vendor, [i]) : "Other";
    if (sector === "Medical") continue;
    const quarter = `${i.date.slice(0, 4)}-Q${Math.ceil(Number(i.date.slice(5, 7)) / 3)}`;
    const cell = cells.get(`${quarter}|${sector}`) ?? { quarter, sector, bills: 0, flagged: 0, byCheck: {} };
    const rules = new Set((audits[i.id]?.findings ?? []).filter((f) => !f.informational && state.decisions?.[f.id] !== "dismissed").map((f) => f.ruleId));
    cell.bills++;
    if (rules.size) cell.flagged++;
    for (const r of rules) cell.byCheck[r] = (cell.byCheck[r] ?? 0) + 1;
    cells.set(`${quarter}|${sector}`, cell);
  }
  return { format: "overbill-index-1", cells: [...cells.values()].filter((c) => c.bills >= MIN_BILLS_PER_CELL).sort((a, b) => `${a.quarter}${a.sector}`.localeCompare(`${b.quarter}${b.sector}`)) };
}

/** Pools contributions; a quarter and sector is published only with at least `minPeople` files behind it. */
export function pool(files: Contribution[], minPeople = 10) {
  const out = new Map<string, Cell & { people: number }>();
  for (const f of files) for (const c of f.cells) {
    const k = `${c.quarter}|${c.sector}`, t = out.get(k) ?? { quarter: c.quarter, sector: c.sector, bills: 0, flagged: 0, byCheck: {}, people: 0 };
    t.bills += c.bills; t.flagged += c.flagged; t.people++;
    for (const [r, n] of Object.entries(c.byCheck)) t.byCheck[r as RuleId] = (t.byCheck[r as RuleId] ?? 0) + n;
    out.set(k, t);
  }
  return [...out.values()].filter((c) => c.people >= minPeople);
}
