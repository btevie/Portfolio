/**
 * Where an export is going decides what it may carry. A profile is a ceiling, never a loosening: the person's own choices (redact, include medical) can only
 * make an export stricter than its profile. Medical bills and the person's private reasoning never go to a vendor; a vendor copy is always masked.
 */
export type Destination = "vendor" | "accountant" | "advisor" | "self";
export interface ExportProfile { label: string; redact: boolean; /** Medical bills may be included at all (still needs the person's opt-in). */ medical: boolean; /** Columns of the findings CSV, by name. */ columns: readonly string[] | "all" }

const NUMBERS = ["vendor", "invoice_number", "invoice_date", "currency", "invoice_total", "rule", "finding", "expected", "invoice_says", "difference", "possible_overcharge_not_confirmed"] as const;
export const PROFILES: Readonly<Record<Destination, ExportProfile>> = {
  vendor: { label: "To the vendor", redact: true, medical: false, columns: NUMBERS },
  accountant: { label: "To your accountant", redact: false, medical: false, columns: [...NUMBERS, "your_decision", "figures_came_from"] },
  advisor: { label: "To a lawyer or adviser", redact: false, medical: true, columns: "all" },
  self: { label: "For yourself", redact: false, medical: true, columns: "all" },
};

export interface ExportChoice { redact?: boolean; includeMedical?: boolean }
export function resolveProfile(dest: Destination | undefined, choice: ExportChoice = {}): { redact: boolean; includeMedical: boolean; columns: readonly string[] | "all" } {
  const p = dest ? PROFILES[dest] : PROFILES.self;
  return { redact: p.redact || !!choice.redact, includeMedical: p.medical && !!choice.includeMedical, columns: p.columns };
}

/** Keeps only the allowed columns, in their original order. */
export function projectColumns<T>(head: readonly string[], row: readonly T[], columns: readonly string[] | "all"): T[] {
  return columns === "all" ? [...row] : row.filter((_, i) => columns.includes(head[i]));
}
