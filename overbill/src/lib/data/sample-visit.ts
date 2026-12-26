"use client";
import { parseStoredState } from "./validate-state";
import { actions } from "./store";

/* Sample bills last for one visit: they go on Log out or once the tab is closed. Bills the person added are never touched. */
const MARK = "overbill:visit", OPEN = "overbill:open-tab";
let started = false;

/** Call once the app is on screen. A reload, or another tab still open, is the same visit and keeps the samples. */
export async function dropSampleFromEndedVisit(): Promise<void> {
  if (started) return;
  started = true;
  try {
    const sameTab = window.sessionStorage.getItem(MARK) !== null;
    const otherTab = !!(await navigator.locks?.query())?.held?.some((l) => l.name === OPEN);
    window.sessionStorage.setItem(MARK, "1");
    void navigator.locks?.request(OPEN, { mode: "shared" }, () => new Promise<never>(() => {}));
    // Only samples that were saved and can be read count: a first visit has nothing from before, and damaged data is never written over.
    const raw = window.localStorage.getItem("overbill:v1");
    if (!sameTab && !otherTab && raw !== null && parseStoredState(raw)?.state.invoices.some((i) => i.source === "demo")) actions.dropSample();
  } catch { /* storage blocked: nothing was saved, so there is nothing to drop */ }
}
