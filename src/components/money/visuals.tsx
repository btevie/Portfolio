"use client";
import { Bus, CircleDot, HeartPulse, Receipt, Repeat, ShoppingBag, ShoppingBasket, Smartphone, UtensilsCrossed, type LucideIcon } from "lucide-react";
import type { BudgetCategory } from "@/lib/money/engine";

/** One colour and icon per budget category, shared by the ring, the envelope tiles and the allocation editor. */
export const CAT: Record<BudgetCategory, { color: string; Icon: LucideIcon }> = {
  "Bills & Utilities": { color: "#5b9df8", Icon: Receipt },
  Subscriptions: { color: "#8b7cf6", Icon: Repeat },
  Telecom: { color: "#3fb2c4", Icon: Smartphone },
  Dining: { color: "#f0795e", Icon: UtensilsCrossed },
  Groceries: { color: "#4fb58c", Icon: ShoppingBasket },
  Transport: { color: "#6c7ef0", Icon: Bus },
  Shopping: { color: "#e8a94a", Icon: ShoppingBag },
  Health: { color: "#e2559b", Icon: HeartPulse },
  Other: { color: "#8a94a6", Icon: CircleDot },
};
export const tint = (color: string, pct = 14) => `color-mix(in oklch, ${color} ${pct}%, var(--card))`;

/** "€1,234.56" becomes ["€1,234", ".56"] so the cents can sit small and grey beside the big figure. */
export function splitMoney(s: string): [string, string] {
  const m = /^(.*?)([.,]\d{2})$/.exec(s);
  return m ? [m[1], m[2]] : [s, ""];
}
export function BigMoney({ value, className = "", ...rest }: { value: string; className?: string } & React.HTMLAttributes<HTMLParagraphElement>) {
  const [main, cents] = splitMoney(value);
  return <p className={className} {...rest}>{main}<span className="text-[0.55em] font-medium text-muted-foreground">{cents}</span></p>;
}

export function CategoryIcon({ category, size = 36 }: { category: BudgetCategory; size?: number }) {
  const { color, Icon } = CAT[category];
  return <span className="grid shrink-0 place-items-center rounded-full text-white" style={{ background: color, width: size, height: size }} aria-hidden><Icon style={{ width: size * 0.5, height: size * 0.5 }} /></span>;
}

export interface Seg { key: string; value: number; color: string }
/** A donut: one arc per segment, a grey track behind, children in the middle. */
export function Donut({ segs, size = 190, stroke = 22, children }: { segs: Seg[]; size?: number; stroke?: number; children?: React.ReactNode }) {
  const r = (size - stroke) / 2, c = 2 * Math.PI * r, total = segs.reduce((a, s) => a + s.value, 0);
  let off = 0;
  return (
    <div className="relative grid place-items-center" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90" aria-hidden>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--muted)" strokeWidth={stroke} />
        {total > 0 && segs.filter((s) => s.value > 0).map((s) => { const len = (s.value / total) * c, gap = segs.length > 1 ? Math.min(3, len / 2) : 0; const el = <circle key={s.key} cx={size / 2} cy={size / 2} r={r} fill="none" stroke={s.color} strokeWidth={stroke} strokeDasharray={`${Math.max(len - gap, 0)} ${c}`} strokeDashoffset={-off} strokeLinecap="butt" />; off += len; return el; })}
      </svg>
      <div className="absolute inset-0 grid place-items-center text-center">{children}</div>
    </div>
  );
}

/** A small percentage ring with a label under it. */
export function MiniRing({ pct, color, label }: { pct: number; color: string; label: string }) {
  const size = 62, stroke = 6, r = (size - stroke) / 2, c = 2 * Math.PI * r, p = Math.max(0, Math.min(pct, 100));
  return (
    <div className="flex w-20 flex-col items-center gap-1 text-center">
      <div className="relative grid place-items-center" style={{ width: size, height: size }}>
        <svg width={size} height={size} className="-rotate-90" aria-hidden><circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--muted)" strokeWidth={stroke} /><circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color} strokeWidth={stroke} strokeLinecap="round" strokeDasharray={`${(p / 100) * c} ${c}`} /></svg>
        <span className="num absolute text-xs font-semibold">{Math.round(pct)}%</span>
      </div>
      <span className="text-xs text-muted-foreground">{label}</span>
    </div>
  );
}

/** Fills a tile from the bottom with a soft wave: the more is left, the higher it sits. */
export function Wave({ pct, color }: { pct: number; color: string }) {
  const h = Math.max(8, Math.min(pct, 100));
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-0" style={{ height: `${h}%` }} aria-hidden>
      <svg viewBox="0 0 100 8" preserveAspectRatio="none" className="block h-3 w-full" style={{ color: tint(color, 26) }}><path d="M0 4 C 15 0, 30 8, 50 4 S 85 0, 100 4 V8 H0 Z" fill="currentColor" /></svg>
      <div className="h-[calc(100%-0.75rem)]" style={{ background: tint(color, 26) }} />
    </div>
  );
}

/** Bars for each day until payday: today in the brand colour, days with a bill or renewal taller and warm. */
export function Runway({ days, billDays }: { days: number; billDays: Set<number> }) {
  const n = Math.min(Math.max(days, 1), 45);
  return (
    <div className="flex h-12 items-end gap-[3px]" role="img" aria-label={`${days} days to payday, ${billDays.size} with a bill or renewal`}>
      {Array.from({ length: n }, (_, i) => {
        const bill = billDays.has(i);
        return <span key={i} className="flex-1 rounded-full" style={{ height: bill ? "100%" : i === 0 ? "80%" : "45%", background: i === 0 ? "var(--primary)" : bill ? "color-mix(in oklch, var(--warn), transparent 15%)" : "var(--muted)" }} />;
      })}
    </div>
  );
}

const AVATAR = ["#f0795e", "#5b9df8", "#e8a94a", "#4fb58c", "#8b7cf6", "#e2559b"];
/** A rounded letter tile in a soft tint, picked from the name so a provider always keeps its colour. */
export function Avatar({ name, size = 36 }: { name: string; size?: number }) {
  let h = 0; for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const color = AVATAR[h % AVATAR.length];
  return <span className="grid shrink-0 place-items-center rounded-xl text-sm font-bold" style={{ width: size, height: size, background: tint(color, 16), color }} aria-hidden>{(name.trim()[0] ?? "?").toUpperCase()}</span>;
}
export const JAR_COLORS = ["#4fb58c", "#5b9df8", "#e8a94a", "#f0795e", "#8b7cf6", "#e2559b"];
