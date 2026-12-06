"use client";
import { useMemo } from "react";
import { today } from "@/lib/data/selectors";
import { useAppState } from "@/lib/data/store";
import { allSubs } from "@/lib/subs/engine";
import { useSubStore } from "@/lib/subs/store";
import { safeToSpend, spendEntries } from "@/lib/money/engine";
import { useMoneyStore } from "@/lib/money/store";
import { sweepEvents, sweepable } from "@/lib/money/sweep";
import { zombieCharges } from "@/lib/money/cancel";

/** One place that joins the saved bills, the subscription store and the money store, so every screen shows the same numbers. */
export function useMoney() {
  const state = useAppState(), subStore = useSubStore(), money = useMoneyStore();
  const day = today(), currency = state.settings.currency as string;
  return useMemo(() => {
    const subs = allSubs(state.invoices, state.vendors, subStore, day);
    const safe = safeToSpend({ asOf: day, currency, accounts: money.accounts, payday: money.payday, invoices: state.invoices, subs, goals: money.goals });
    const entries = spendEntries({ invoices: state.invoices, vendors: state.vendors, manual: money.manual, rules: money.rules, splits: money.splits, currency });
    const events = sweepEvents({ cancellations: money.cancellations, negotiations: money.negotiations, recovery: state.recovery });
    const zombies = zombieCharges(money.cancellations, state.invoices, money.manual, money.dismissed);
    return { state, money, day, currency, subs, safe, entries, events, toSweep: sweepable(events, money.swept), zombies };
  }, [state, subStore, money, day, currency]);
}
