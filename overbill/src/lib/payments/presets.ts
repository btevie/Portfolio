/** Saved column choices for bank statements, one per format. Only column names are stored, never transactions. */
import { statementSignature, type SignConvention } from "./match";

export interface StatementColumns { date: string; description: string; amount: string; currency?: string; reference?: string }
export interface StatementPreset { name: string; columns: StatementColumns }
const KEY = "overbill:statement-presets";
const read = (): Record<string, StatementPreset> => {
  try { const v = JSON.parse(localStorage.getItem(KEY) ?? "{}"); return v && typeof v === "object" ? v : {}; } catch { return {}; }
};
const valid = (p: unknown): p is StatementPreset => {
  const c = (p as StatementPreset)?.columns;
  return !!c && typeof c.date === "string" && typeof c.description === "string" && typeof c.amount === "string" && [c.currency, c.reference].every((x) => x === undefined || typeof x === "string");
};

export const headerNames = (text: string): string[] => (text.replace(/^\uFEFF/, "").split(/\r?\n/, 1)[0] ?? "").split(/[,;\t]/).map((h) => h.trim().replace(/^"|"$/g, "")).filter(Boolean);
export function presetFor(text: string): StatementPreset | undefined { const p = read()[statementSignature(text)]; return valid(p) ? p : undefined; }
export function savePreset(text: string, preset: StatementPreset | null) {
  try {
    const all = read(), k = statementSignature(text);
    delete all[k];
    if (preset) all[k] = preset;
    localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(Object.entries(all).slice(-30))));
  } catch { /* storage unavailable: chosen again next time */ }
}

// Which sign convention you chose is remembered per statement format (its column names only), so a bank file asks once.
const CONV_KEY = "overbill:statement-conventions";
export function rememberedConvention(text: string): SignConvention | undefined {
  try { const v = (JSON.parse(localStorage.getItem(CONV_KEY) ?? "{}") as Record<string, string>)[statementSignature(text)]; return v === "negative-out" || v === "positive-out" ? v : undefined; } catch { return undefined; }
}
export function rememberConvention(text: string, c: SignConvention) {
  try { const all = JSON.parse(localStorage.getItem(CONV_KEY) ?? "{}") as Record<string, string>; all[statementSignature(text)] = c; localStorage.setItem(CONV_KEY, JSON.stringify(Object.fromEntries(Object.entries(all).slice(-50)))); } catch { /* storage unavailable: asked again next time */ }
}
