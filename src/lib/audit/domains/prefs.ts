import { REGIMES } from "./clocks";
import type { TelecomContext } from "./telecom";

/** What the person told Overbill about a telecom account. Stored beside the data in this browser, never sent anywhere. */
export interface TelecomPrefs { disconnectedLines: string[]; activeLines: string[]; ownsEquipment: boolean; activeAddons: string[]; includedGb?: string; overageRatePerGb?: string }
export interface DomainPrefs { telecom: Record<string, TelecomPrefs>; shortWindow: string; longWindow: string }

export const DEFAULT_PREFS: DomainPrefs = { telecom: {}, shortWindow: "carrier-60", longWindow: "tariff-3y" };

const strs = (v: unknown, max = 40): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.length <= 60).slice(0, max) : []);
const amount = (v: unknown): string | undefined => (typeof v === "string" && /^\d{1,6}(\.\d{1,4})?$/.test(v) ? v : undefined);

/** Never trusts what is in storage: anything unexpected falls back to the defaults. */
export function parsePrefs(raw: string): DomainPrefs {
  try {
    const x = JSON.parse(raw) as Record<string, unknown>;
    if (!x || typeof x !== "object") return DEFAULT_PREFS;
    const telecom: DomainPrefs["telecom"] = {};
    for (const [id, t] of Object.entries((x.telecom ?? {}) as Record<string, Record<string, unknown>>).slice(0, 200)) {
      if (!t || typeof t !== "object") continue;
      telecom[id] = { disconnectedLines: strs(t.disconnectedLines), activeLines: strs(t.activeLines), ownsEquipment: t.ownsEquipment === true, activeAddons: strs(t.activeAddons), includedGb: amount(t.includedGb), overageRatePerGb: amount(t.overageRatePerGb) };
    }
    const id = (v: unknown, kind: "carrier" | "tariff", d: string) => REGIMES.find((r) => r.id === v && r.kind === kind)?.id ?? d;
    return { telecom, shortWindow: id(x.shortWindow, "carrier", DEFAULT_PREFS.shortWindow), longWindow: id(x.longWindow, "tariff", DEFAULT_PREFS.longWindow) };
  } catch { return DEFAULT_PREFS; }
}

export function telecomContext(p?: TelecomPrefs): TelecomContext {
  if (!p) return {};
  return {
    ...(p.disconnectedLines.length ? { disconnectedLines: p.disconnectedLines } : {}), ...(p.activeLines.length ? { activeLines: p.activeLines } : {}),
    ...(p.ownsEquipment ? { ownsEquipment: true } : {}), ...(p.activeAddons.length ? { activeAddons: p.activeAddons } : {}),
    ...(p.includedGb && p.overageRatePerGb ? { plan: { includedGb: p.includedGb, overageRatePerGb: p.overageRatePerGb } } : {}),
  };
}
