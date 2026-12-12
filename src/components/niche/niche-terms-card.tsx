"use client";
import { useState } from "react";
import { actions } from "@/lib/data/store";
import { NICHE_PACKS, type NichePackId, type NicheTerms } from "@/lib/niche/types";
import { cleanNicheTermsReport } from "@/lib/niche/validate";
import type { Vendor } from "@/lib/types";
import { Button, Disclosure, fieldClass } from "@/components/ui";

const PACK: Record<NichePackId, string> = { payload: "QR-bill, bank file and e-invoice checks", usage: "Seat jumps, tiers and prepaid balance", logistics: "Demurrage, detention and charter", hospitality: "Service charge, tips and VAT" };
type Mode = "auto" | "on" | "off";
const list = (s: string) => s.split(",").map((x) => x.trim()).filter(Boolean);
const tiersOf = (s: string) => list(s).map((t) => { const m = /^(\d+)\s*(?:-\s*(\d+)|\+)\s*:\s*([\d.]+)$/.exec(t); return m ? { fromDay: Number(m[1]), ...(m[2] ? { toDay: Number(m[2]) } : {}), rate: m[3] } : null; });

/** Opt-in terms for the niche checks. A pack set to "auto" runs when the bill itself shows it applies. */
export function NicheTermsCard({ vendor }: { vendor: Vendor }) {
  const n = vendor.contract?.niche;
  const [mode, setMode] = useState<Record<NichePackId, Mode>>(() => Object.fromEntries(NICHE_PACKS.map((p) => [p, n?.packs?.includes(p) ? "on" : n?.off?.includes(p) ? "off" : "auto"])) as Record<NichePackId, Mode>);
  const [f, setF] = useState({
    prepaidBalance: n?.usage?.prepaidBalance ?? "", prepaidUnits: n?.usage?.prepaidUnits ?? "", retro: n?.usage?.retroactiveAllowed === true,
    freeDays: n?.logistics?.freeDays !== undefined ? String(n.logistics.freeDays) : "", countStart: n?.logistics?.countStartDay === true, weekends: n?.logistics?.skipWeekends === true,
    tiers: (n?.logistics?.tiers ?? []).map((t) => `${t.fromDay}${t.toDay ? `-${t.toDay}` : "+"}:${t.rate}`).join(", "),
    blockRate: n?.logistics?.charter?.blockHourRate ?? "", included: (n?.logistics?.charter?.included ?? []).join(", "), passThrough: (n?.logistics?.charter?.passThrough ?? []).join(", "), markup: n?.logistics?.charter?.markupCapPct ?? "",
    country: n?.hospitality?.country ?? "",
  });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const set = (k: keyof typeof f, v: string | boolean) => setF((x) => ({ ...x, [k]: v }));

  function save(e: React.FormEvent) {
    e.preventDefault();
    const tiers = tiersOf(f.tiers);
    if (tiers.some((t) => !t)) return setMsg({ ok: false, text: "Write tiers like 1-4:100, 5+:200 (day range, then the daily rate)." });
    const raw: NicheTerms = {
      packs: NICHE_PACKS.filter((p) => mode[p] === "on"), off: NICHE_PACKS.filter((p) => mode[p] === "off"),
      usage: { ...(f.prepaidBalance ? { prepaidBalance: f.prepaidBalance } : {}), ...(f.prepaidUnits ? { prepaidUnits: f.prepaidUnits } : {}), ...(f.retro ? { retroactiveAllowed: true } : {}) },
      logistics: { ...(f.freeDays ? { freeDays: Number(f.freeDays) } : {}), ...(f.countStart ? { countStartDay: true } : {}), ...(f.weekends ? { skipWeekends: true } : {}), ...(tiers.length ? { tiers: tiers as NonNullable<(typeof tiers)[number]>[] } : {}),
        charter: { ...(f.blockRate ? { blockHourRate: f.blockRate } : {}), ...(f.included ? { included: list(f.included) } : {}), ...(f.passThrough ? { passThrough: list(f.passThrough) } : {}), ...(f.markup ? { markupCapPct: f.markup } : {}) } },
      hospitality: { ...(f.country ? { country: f.country } : {}), ...(n?.hospitality?.vatRates ? { vatRates: n.hospitality.vatRates } : {}) },
    };
    const { terms: clean, dropped } = cleanNicheTermsReport(raw);
    if (dropped.length) return setMsg({ ok: false, text: `Not saved: ${dropped.join(", ")} ${dropped.length === 1 ? "was" : "were"} not valid. Amounts are plain numbers like 150 or 4200.50; the country is two letters.` });
    const typed = [f.prepaidBalance, f.prepaidUnits, f.freeDays, f.tiers, f.blockRate, f.included, f.passThrough, f.markup, f.country].some(Boolean);
    if (typed && !clean) return setMsg({ ok: false, text: "Some values were not valid numbers or codes. Amounts are plain numbers like 150 or 4200.50; the country is two letters." });
    actions.setNicheTerms(vendor.id, clean ?? null);
    setMsg({ ok: true, text: clean ? "Saved. Findings update on this vendor's bills." : "Cleared." });
  }
  const count = (n?.packs?.length ?? 0) + (n?.off?.length ?? 0) + (n?.usage ? 1 : 0) + (n?.logistics ? 1 : 0) + (n?.hospitality ? 1 : 0);
  return (
    <Disclosure title="Specialist checks" subtitle={count ? "Terms entered" : "Optional: QR-bills, seats, demurrage, tips and VAT"}>
      <form onSubmit={save} className="grid gap-4">
        <fieldset className="grid gap-2"><legend className="text-xs font-medium text-muted-foreground">Which checks run for {vendor.name}</legend>
          {NICHE_PACKS.map((p) => <label key={p} className="flex items-center justify-between gap-3 text-sm">{PACK[p]}<select aria-label={PACK[p]} className={`${fieldClass} h-9 w-32`} value={mode[p]} onChange={(e) => setMode((m) => ({ ...m, [p]: e.target.value as Mode }))}><option value="auto">When the bill shows it</option><option value="on">Always</option><option value="off">Never</option></select></label>)}
        </fieldset>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="text-sm font-medium">Prepaid balance left<input inputMode="decimal" className={`${fieldClass} mt-1.5`} value={f.prepaidBalance} onChange={(e) => set("prepaidBalance", e.target.value)} placeholder="e.g. 250" /></label>
          <label className="text-sm font-medium">Prepaid units left<input inputMode="decimal" className={`${fieldClass} mt-1.5`} value={f.prepaidUnits} onChange={(e) => set("prepaidUnits", e.target.value)} placeholder="hours or credits" /></label>
          <label className="flex items-end gap-2 pb-2 text-sm"><input type="checkbox" checked={f.retro} onChange={(e) => set("retro", e.target.checked)} />Retroactive tier changes are allowed</label>
          <label className="text-sm font-medium">Free days<input inputMode="numeric" className={`${fieldClass} mt-1.5`} value={f.freeDays} onChange={(e) => set("freeDays", e.target.value)} placeholder="e.g. 5" /></label>
          <label className="text-sm font-medium sm:col-span-2">Daily tiers after free time<input className={`${fieldClass} mt-1.5`} value={f.tiers} onChange={(e) => set("tiers", e.target.value)} placeholder="1-4:100, 5+:200" /></label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.countStart} onChange={(e) => set("countStart", e.target.checked)} />The first day counts</label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.weekends} onChange={(e) => set("weekends", e.target.checked)} />Weekends do not count</label>
          <span />
          <label className="text-sm font-medium">Charter block-hour rate<input inputMode="decimal" className={`${fieldClass} mt-1.5`} value={f.blockRate} onChange={(e) => set("blockRate", e.target.value)} /></label>
          <label className="text-sm font-medium">Mark-up cap on costs (%)<input inputMode="decimal" className={`${fieldClass} mt-1.5`} value={f.markup} onChange={(e) => set("markup", e.target.value)} /></label>
          <span />
          <label className="text-sm font-medium">Costs the rate includes<input className={`${fieldClass} mt-1.5`} value={f.included} onChange={(e) => set("included", e.target.value)} placeholder="fuel, crew hotel" /></label>
          <label className="text-sm font-medium">Costs billed on at cost<input className={`${fieldClass} mt-1.5`} value={f.passThrough} onChange={(e) => set("passThrough", e.target.value)} placeholder="landing, navigation" /></label>
          <label className="text-sm font-medium">Country of supply (hotel, restaurant)<input maxLength={2} className={`${fieldClass} mt-1.5 uppercase`} value={f.country} onChange={(e) => set("country", e.target.value)} placeholder="DE" /></label>
        </div>
        <p className="text-xs text-muted-foreground">Only what you enter is used. Amounts are in the bill&apos;s currency. VAT rates are checked against a built-in table that is a question, not a verdict.</p>
        <div className="flex items-center gap-3"><Button type="submit" variant="primary" size="sm">Save</Button>{msg && <p role="status" className={msg.ok ? "text-sm text-ok" : "text-sm text-bad"}>{msg.text}</p>}</div>
      </form>
    </Disclosure>
  );
}
