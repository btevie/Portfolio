"use client";

import { useMemo } from "react";
import { formatMoney } from "@/lib/audit/money";
import { disputeRangeFor } from "@/lib/data/selectors";
import { fromMinor } from "@/lib/engine/minor";
import type { AppState, Invoice } from "@/lib/types";

/** What could be disputed while a figure or a credit is still in doubt. A guide only: it is never added to any total or note. */
export function DisputeRange({ state, inv }: { state: AppState; inv: Invoice }) {
  const range = useMemo(() => disputeRangeFor(state, inv.id), [state, inv.id]);
  if (!range || range.kind === "point" || (range.kind === "range" && range.maxMinor === BigInt(0))) return null;
  const money = (n: bigint) => formatMoney(fromMinor(n, inv.currency), inv.currency);
  return (
    <div data-testid="dispute-range" data-kind={range.kind} className="mb-4 rounded-2xl bg-canvas px-4 py-3 text-sm ring-1 ring-line">
      <p className="font-semibold tabular-nums">
        {range.kind === "withheld" ? "No dispute amount yet" : range.minMinor === range.maxMinor ? `Possible dispute: ${money(range.maxMinor)} on every reading` : `Possible dispute: ${money(range.minMinor)} to ${money(range.maxMinor)}`}
      </p>
      <p className="mt-0.5 text-muted-foreground">{range.kind === "withheld" ? "A figure below cannot be bounded, so no amount is worked out." : "Not confirmed, and not counted in your totals. It depends on:"}</p>
      <ul className="mt-1 list-disc space-y-0.5 pl-5 text-muted-foreground">{range.reasons.map((r, i) => <li key={i} className="break-words">{r}</li>)}</ul>
    </div>
  );
}
