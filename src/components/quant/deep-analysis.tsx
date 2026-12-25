"use client";
import Link from "next/link";
import { useMemo } from "react";
import { RULE_META } from "@/lib/audit/engine";
import { formatMoney } from "@/lib/audit/money";
import { today } from "@/lib/data/selectors";
import { useAppState } from "@/lib/data/store";
import { BENFORD_MIN_SAMPLE, centProfile, digitTest, lineAmountsByCurrency, thresholdBunching } from "@/lib/quant/digits";
import { cycleAnalytics, type CycleRow } from "@/lib/quant/cycle";
import { spendBreakdown } from "@/lib/quant/spend";
import type { Currency } from "@/lib/types";
import { Disclosure } from "@/components/ui";

const pct = (v: number | null) => (v === null ? "—" : `${Math.round(v * 100)}%`);
const days = (v: number | null) => (v === null ? "—" : `${v} d`);
const money = (cents: number, c: Currency, signed = false) => formatMoney((cents / 100).toFixed(2), c, { signed });
const Table = ({ caption, head, rows }: { caption: string; head: string[]; rows: React.ReactNode[][] }) => (
  <div className="overflow-x-auto"><table className="num w-full text-xs"><caption className="mb-1 text-left text-sm font-semibold">{caption}</caption>
    <thead className="text-muted-foreground"><tr>{head.map((h, i) => <th key={h} scope="col" className={i ? "py-1 pl-3 text-right font-medium" : "py-1 text-left font-medium"}>{h}</th>)}</tr></thead>
    <tbody className="divide-y divide-line">{rows.map((r, n) => <tr key={n}>{r.map((c, i) => i ? <td key={i} className="py-1.5 pl-3 text-right whitespace-nowrap">{c}</td> : <th key={i} scope="row" className="py-1.5 text-left font-normal whitespace-nowrap">{c}</th>)}</tr>)}</tbody>
  </table></div>
);

/** Digit and cent-ending screens over all stored line amounts. Hidden until there are enough of them. */
export function DigitForensics() {
  const { invoices } = useAppState();
  const groups = useMemo(() => lineAmountsByCurrency(invoices).map((g) => ({ ...g, cents: centProfile(g.amounts), bunching: thresholdBunching(g.amounts), tests: (["first", "second"] as const).map((p) => digitTest(g.amounts, p)) })).filter((g) => g.cents), [invoices]);
  if (!groups.length) return null;
  return (
    <Disclosure className="mb-5" title="Number patterns" subtitle="Cent endings and Benford digit checks across your bills">
      <div className="space-y-5">
        {groups.map((g) => (
          <section key={g.currency} className="space-y-3">
            <h3 className="text-sm font-semibold">{g.currency}, {g.cents!.n} line amounts</h3>
            <Table caption="Cent endings" head={["Ending", "Lines", "Share"]} rows={g.cents!.buckets.map((b) => [b.label, b.count, pct(b.share)])} />
            {g.cents!.justBelow.length > 0 && <p className="text-xs">Just under a round limit (within 2%): {g.cents!.justBelow.map((x) => `${x.count} under ${x.threshold.toLocaleString("en")}`).join(", ")}.</p>}
            {g.bunching.map((b) => <p key={b.threshold} className="text-xs">{b.below} amounts sit just under {b.threshold.toLocaleString("en")} and {b.above} just over it. That lean is unlikely by chance, so check whether an approval limit sits there.</p>)}
            {g.tests.map((t) => t && (
              <details key={t.position}><summary className="min-h-9 cursor-pointer text-sm">{t.position === "first" ? "First" : "Second"} digit: <strong>{t.conformity}</strong> (MAD {t.mad.toFixed(4)}, χ² {t.chi2.toFixed(1)}{t.chi2Exceeded ? ", above the 95% limit" : ""})</summary>
                <Table caption={`${t.position === "first" ? "First" : "Second"}-digit shares`} head={["Digit", "Yours", "Benford"]} rows={t.rows.map((r) => [r.digit, pct(r.observed), pct(r.expected)])} />
              </details>
            ))}
            {!g.tests[0] && <p className="text-xs text-muted-foreground">Benford digit checks need {BENFORD_MIN_SAMPLE} line amounts.</p>}
          </section>
        ))}
        <p className="text-xs text-muted-foreground">Fixed price lists and small samples depart from these patterns for innocent reasons. A departure is a reason to look, not evidence of a wrong bill.</p>
      </div>
    </Disclosure>
  );
}

export function SpendDecomposition({ vendorId }: { vendorId: string }) {
  const { invoices } = useAppState();
  const list = useMemo(() => { const mine = invoices.filter((i) => i.vendorId === vendorId); return [...new Set(mine.map((i) => i.currency))].map((c) => spendBreakdown(mine, c)).filter((x) => x !== null); }, [invoices, vendorId]);
  if (!list.length) return null;
  return (
    <Disclosure className="mb-5" title="Spend breakdown" subtitle="Baseline, usage, one-off charges and month-over-month change">
      <div className="space-y-5">
        {list.map((s) => (
          <section key={s.currency} className="space-y-3">
            <Table caption={`Monthly spend (${s.currency})`} head={["Month", "Baseline", "Variable", "One-off", "Tax, other", "Total", "Change"]}
              rows={s.months.slice(-12).map((m) => [m.month, money(m.baseline, s.currency), money(m.variable, s.currency), money(m.oneOff, s.currency), money(m.other, s.currency), money(m.total, s.currency), m.delta === null ? "—" : money(m.delta, s.currency, true)])} />
            {s.cv !== null && <p className="text-xs">Month-to-month variation (coefficient of variation): <strong>{pct(s.cv)}</strong>.</p>}
            {s.outliers.length > 0 && <div><h4 className="text-xs font-semibold">Lines that stand out</h4><ul className="mt-1 space-y-1 text-xs">{s.outliers.slice(0, 6).map((o) => <li key={`${o.invoiceId}${o.description}`}><Link href={`/invoices/${o.invoiceId}`} className="text-primary hover:underline">{o.month}: {o.description}</Link>, {money(o.amount, s.currency)}{o.usual === null ? " (one-off)" : ` against a usual ${money(o.usual, s.currency)}`}</li>)}</ul></div>}
          </section>
        ))}
      </div>
    </Disclosure>
  );
}

const typeName = (k: string) => RULE_META.find((r) => r.id === k)?.name ?? "Added by hand";

export function CycleAnalytics() {
  const state = useAppState();
  const cur = state.settings.currency;
  const a = useMemo(() => cycleAnalytics(state.recovery, cur, today()), [state.recovery, cur]);
  if (a.overall.cases < 2) return null;
  const cells = (r: CycleRow, name: string) => [name, r.cases, days(r.responseDays), days(r.settleDays), pct(r.realization), pct(r.netYield), formatMoney(r.back, cur)];
  const head = ["", "Cases", "Reply", "Settled", "Promise kept", "Net yield", "Back"];
  return (
    <Disclosure title="Recovery analytics" subtitle={`Reply times, settlement and yield (${cur})`}>
      <div className="space-y-5">
        <Table caption="By vendor" head={["Vendor", ...head.slice(1)]} rows={[cells(a.overall, a.overall.key), ...a.byVendor.map((r) => cells(r, r.key))]} />
        <Table caption="By finding type" head={["Finding type", ...head.slice(1)]} rows={a.byType.map((r) => cells(r, typeName(r.key)))} />
        <p className="text-xs text-muted-foreground">Reply and settled are median days. Promise kept is money arrived against money promised. Net yield is money back against money claimed on closed cases. A dash means nothing recorded yet.</p>
      </div>
    </Disclosure>
  );
}
