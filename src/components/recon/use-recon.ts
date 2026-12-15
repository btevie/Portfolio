"use client";
import { useEffect, useMemo, useState } from "react";
import { today } from "@/lib/data/selectors";
import { useAppState } from "@/lib/data/store";
import { reconIsHeavy, runReconOffThread } from "@/lib/compute-offthread";
import { runRecon } from "@/lib/recon";
import { useReconStore } from "@/lib/recon/store";

type Out = ReturnType<typeof runRecon>;
const EMPTY: Out = runRecon({ state: { invoices: [], recovery: [] }, quotes: [], statements: [], holds: [], today: "1970-01-01" });

/** Small books are checked at once; a large one is checked in a worker, and `checking` says so while the last answer stays on screen. */
export function useRecon() {
  const state = useAppState(), store = useReconStore(), day = today();
  const input = useMemo(() => ({ state, quotes: store.quotes, statements: store.statements, holds: store.holds, today: day, rates: store.rates, links: store.links, rejected: store.rejected }), [state, store, day]);
  const heavy = reconIsHeavy(input);
  const quick = useMemo(() => (heavy ? null : runRecon(input)), [input, heavy]);
  const [late, setLate] = useState<{ input: typeof input; out: Out } | null>(null);
  useEffect(() => {
    if (!heavy) return;
    let live = true;
    runReconOffThread(input).then((out) => { if (live) setLate({ input, out }); }).catch(() => { if (live) setLate({ input, out: runRecon(input) }); }); // the worker failed: check here instead
    return () => { live = false; };
  }, [input, heavy]);
  const checking = heavy && late?.input !== input;
  const out = quick ?? late?.out ?? EMPTY;
  return useMemo(() => ({ state, store, day, checking, ...out }), [state, store, day, checking, out]);
}
