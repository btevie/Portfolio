"use client";
import { useMemo } from "react";
import { today } from "@/lib/data/selectors";
import { useAppState } from "@/lib/data/store";
import { runRecon } from "@/lib/recon";
import { useReconStore } from "@/lib/recon/store";

export function useRecon() {
  const state = useAppState(), store = useReconStore(), day = today();
  return useMemo(() => ({ state, store, day, ...runRecon({ state, quotes: store.quotes, statements: store.statements, holds: store.holds, today: day }) }), [state, store, day]);
}
