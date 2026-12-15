"use client";
import { actions } from "../data/store";
import type { Invoice } from "../types";
import { buildReconSample, SAMPLE_BILL_PREFIX } from "./sample";
import { hasSampleRecon, reconActions, type ReconStore } from "./store";

export const isSampleBill = (i: Pick<Invoice, "id">) => i.id.startsWith(SAMPLE_BILL_PREFIX);
export const hasReconSample = (invoices: Pick<Invoice, "id">[], store: ReconStore) => invoices.some(isSampleBill) || hasSampleRecon(store);

/** Adds the fictional bills and the saved statements and rates that go with them. Safe to press twice: nothing is added a second time. */
export function loadReconSample(existing: Pick<Invoice, "id">[]) {
  const s = buildReconSample(), have = new Set(existing.map((i) => i.id));
  const fresh = s.invoices.filter((i) => !have.has(i.id));
  if (fresh.length) actions.addInvoices(fresh, s.vendors);
  reconActions.addSample({ statements: s.statements, rates: s.rates });
  return fresh.length;
}

/** Removes the sample bills, their vendors, and the sample statements, rates, groups and dismissals. Nothing of yours is touched. */
export function removeReconSample() {
  const s = buildReconSample();
  actions.removeInvoicesAndVendors(s.invoices.map((i) => i.id), s.vendors.map((v) => v.id));
  reconActions.removeSample();
}
