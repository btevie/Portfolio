"use client";
import Link from "next/link";
import { useMemo } from "react";
import { TrendingUp } from "lucide-react";
import { formatMoney } from "@/lib/audit/money";
import { useAppState } from "@/lib/data/store";
import { today } from "@/lib/data/selectors";
import { billWatch } from "@/lib/parity/watch";

/** One row into the price watch, naming the nearest promo cliff when there is one. */
export function WatchLink() {
  const state = useAppState();
  const day = today();
  const w = useMemo(() => billWatch(state, day), [state, day]);
  const c = w.cliffs[0];
  return (
    <Link href="/subscriptions" className="flex min-h-11 items-center gap-3 rounded-xl bg-card px-4 py-3 text-sm active:bg-muted">
      <TrendingUp className="size-5 shrink-0 text-muted-foreground" aria-hidden />
      <span className="min-w-0"><strong className="font-semibold">Subscriptions and promo watch.</strong>{" "}
        {c ? `${c.vendorName} promo ${c.daysLeft < 0 ? "has ended" : c.daysLeft === 0 ? "ends today" : `ends in ${c.daysLeft} day${c.daysLeft === 1 ? "" : "s"}`}${c.shock ? `; next bill ${formatMoney(c.shock, c.currency, { signed: true })}` : ""}.` : `${w.creep.length} price rise${w.creep.length === 1 ? "" : "s"}, ${w.overlaps.length} possible overlap${w.overlaps.length === 1 ? "" : "s"}.`}</span>
    </Link>
  );
}
