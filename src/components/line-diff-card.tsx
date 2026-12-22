"use client";
import { Card, Pill, SectionHeader } from "@/components/ui";
import { configFromSettings } from "@/lib/audit/engine";
import { isSummaryOnly } from "@/lib/audit/input-detail";
import { compareLines, type LineCompareRow } from "@/lib/audit/line-compare";
import { D, formatMoney } from "@/lib/audit/money";
import type { StepUp } from "@/lib/audit/promo";
import { fromMinor } from "@/lib/engine/minor";
import { useAppState } from "@/lib/data/store";
import { today } from "@/lib/data/selectors";
import { isSimulated } from "@/lib/evidence";
import { fmtDate } from "@/lib/format";
import type { Invoice } from "@/lib/types";

/** This bill against the previous one from the same vendor, line by line. */
export function LineDiffCard({ inv }: { inv: Invoice }) {
  const state = useAppState();
  if (inv.isCredit) return null;
  const cmp = compareLines(inv, {
    today: today(), config: configFromSettings(state.settings), contractRates: state.contractRates, vendor: state.vendors.find((v) => v.id === inv.vendorId),
    invoices: state.invoices.filter((i) => !i.isCredit && !isSimulated(i)),
  });
  if (isSummaryOnly(inv) || cmp?.skipped) return (
    <Card className="mt-6">
      <SectionHeader title="Line by line" description="Line checks and the line comparison are skipped. Totals, tax, dates, duplicates and price history are still checked." />
      <p className="px-5 py-4 text-sm text-muted-foreground"><Pill className="mr-2">SUMMARY_ONLY</Pill>{isSummaryOnly(inv) ? "This bill gives a total, not an itemised list." : "The earlier bills from this vendor give totals only."}</p>
    </Card>
  );
  if (!cmp) return null;
  const m = (v: string) => formatMoney(v, inv.currency);
  const signed = (v: string) => formatMoney(v, inv.currency, { signed: true });
  const count = (s: LineCompareRow["status"]) => cmp.rows.filter((r) => r.status === s).length;
  const net = fromMinor(cmp.rows.reduce((a, r) => a + BigInt(r.deltaMinor), BigInt(0)), inv.currency);
  return (
    <Card className="mt-6">
      <SectionHeader title={`Line by line vs ${cmp.previous.number || "the previous bill"}`} description={`Previous invoice from ${cmp.previous.vendorName}, ${fmtDate(cmp.previous.date)}. Lines are paired only when the descriptions match exactly; a price change is something to ask about, not a confirmed error.`} />
      <p className="num px-5 pb-3 text-xs text-muted-foreground">{count("new")} added · {count("gone")} removed · {count("changed")} changed · line totals {signed(net)}</p>
      <div className="overflow-x-auto">
        <table className="stack-sm w-full text-sm md:min-w-[520px]">
          <caption className="sr-only">Line items compared with the previous invoice</caption>
          <thead className="border-b border-line-strong text-left text-xs text-muted-foreground"><tr><th scope="col" className="px-5 py-2.5 font-medium">Line</th><th scope="col" className="px-3 py-2.5 text-right font-medium">Before</th><th scope="col" className="px-3 py-2.5 text-right font-medium">Now</th><th scope="col" className="px-5 py-2.5 text-right font-medium">Change</th></tr></thead>
          <tbody className="divide-y divide-line">
            {cmp.rows.map((r, i) => (
              <tr key={i}>
                <td className="px-5 py-2.5">{r.description}{r.kind === "fee" && <Pill className="ml-2">Fee</Pill>}{r.step && <StepNote step={r.step} money={m} />}</td>
                <td data-label="Before" className="num px-3 py-2.5 text-right tabular-nums">{r.prevUnit ? `${r.prevQty} × ${m(r.prevUnit)}` : "—"}</td>
                <td data-label="Now" className="num px-3 py-2.5 text-right tabular-nums">{r.unit ? `${r.qty} × ${m(r.unit)}` : "—"}</td>
                <td data-label="Change" className="num px-5 py-2.5 text-right font-medium tabular-nums">
                  {r.status === "new" ? <><Pill tone="warn">Added</Pill> {signed(r.delta)}</> : r.status === "gone" ? <><Pill>Removed</Pill> {signed(r.delta)}</> : r.status === "same" ? <span className="text-muted-foreground">No change</span>
                    : <span className={D(r.delta).gt(0) ? "text-warn" : D(r.delta).lt(0) ? "text-ok" : undefined}>{signed(r.delta)}<span className="block text-xs font-normal">{r.unitDiff && !D(r.unitDiff).isZero() ? `${signed(r.unitDiff)} per unit${r.unitPct ? ` (${Number(r.unitPct) > 0 ? "+" : ""}${r.unitPct}%)` : ""}` : "Quantity or total changed"}</span></span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {cmp.discountDrop && <p className="num border-t border-line px-5 py-3 text-sm">Bill discount went from {m(cmp.discountDrop.from)} to {m(cmp.discountDrop.to)}.<StepNote step={cmp.discountDrop.step} money={m} /></p>}
    </Card>
  );
}

function StepNote({ step, money }: { step: StepUp; money: (v: string) => string }) {
  return (
    <span className="mt-1 block text-xs text-muted-foreground">
      <Pill className="mr-1.5" tone={step.kind === "expected" ? "info" : "warn"}>{step.kind === "expected" ? "Expected: promo ended" : step.kind === "above_announced" ? "Above announced price" : "Unannounced rise"}</Pill>
      {step.kind === "unannounced" ? "No recorded promo explains it." : step.kind === "above_announced" ? `Promo ended ${fmtDate(step.ends)}; announced price was ${money(step.standardPrice)}.` : `Ended ${fmtDate(step.ends)}${step.standardPrice ? `; within the announced ${money(step.standardPrice)}.` : "; no price afterwards was recorded, so the size is not checked."}`}
    </span>
  );
}
