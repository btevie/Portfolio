"use client";
import { useEffect } from "react";
import { useAppState } from "@/lib/data/store";

export type Account = { signedUp: boolean; sample: boolean };

/** Reads the saved bills for the landing page. Loaded after the page is on screen, so the app's data code never holds up first paint. */
export function HeroAccount({ onAccount }: { onAccount: (a: Account) => void }) {
  const state = useAppState();
  const signedUp = state.user.email !== "" && state.user.email !== "demo@overbill.example";
  const sample = state.invoices.some((i) => i.source === "demo");
  useEffect(() => { onAccount({ signedUp, sample }); }, [signedUp, sample, onAccount]);
  return null;
}
