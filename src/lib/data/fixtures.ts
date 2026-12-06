import type { AppState, Invoice, RecoveryRecord } from "../types";
import { createSeedState } from "./seed";
import type { ProfileId } from "./profiles";

const shift = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
export const STRESS_BILLS = 400;

/** Fictional data only. Dates are relative to `today`, so "overdue" and "due soon" stay true. */
export function createFixture(id: ProfileId, today: string): AppState {
  const seed = createSeedState();
  const bill = (key: string, vendorId: string, currency: string, total: string, due: number, extra: Partial<Invoice> = {}): Invoice => ({
    id: `fx-${key}`, vendorId, vendorName: seed.vendors.find((v) => v.id === vendorId)!.name, number: `FX-${key}`, date: shift(today, due - 30), dueDate: shift(today, due), currency,
    lineItems: [{ id: `fx-${key}-l1`, description: "Service period", quantity: "1", unitPrice: total, total, kind: "item" }],
    subtotal: total, discounts: "0.00", fees: "0.00", taxAmount: "0.00", total, paymentStatus: "unpaid", source: "demo", createdAt: 1, ...extra,
  });
  const invoices: Invoice[] = [
    bill("usd", "v-lumen", "USD", "420.00", 5),
    bill("gbp", "v-northwind", "GBP", "180.00", 11),
    bill("late", "v-orbit", "USD", "250.00", -9),
    bill("refund", "v-brightline", "GBP", "96.00", -20, { paymentStatus: "paid" }),
    bill("credit", "v-brightline", "GBP", "40.00", -4, { isCredit: true }),
  ];
  const kase = (key: string, r: Partial<RecoveryRecord> & Pick<RecoveryRecord, "vendorId" | "invoiceId" | "amount" | "currency" | "status">): RecoveryRecord => ({
    id: `fx-case-${key}`, vendorName: seed.vendors.find((v) => v.id === r.vendorId)!.name, title: `Sandbox ${key} dispute`, notes: "", createdAt: shift(today, -30), updatedAt: shift(today, -3), source: "demo", ...r,
  });
  const recovery: RecoveryRecord[] = [
    kase("overdue", { vendorId: "v-orbit", invoiceId: "fx-late", amount: "250.00", currency: "USD", status: "disputed", followUpDate: shift(today, -6), nextStep: "Chase the reply" }),
    kase("part-refund", { vendorId: "v-brightline", invoiceId: "fx-refund", amount: "96.00", currency: "GBP", status: "credit_issued", confirmedAmount: "60.00", recoveredAmount: "25.00" }),
  ];
  const state: AppState = { ...seed, user: { id: "u-sandbox", name: "Sandbox", email: "sandbox@overbill.example", company: "Sandbox" }, invoices: [...seed.invoices, ...invoices], recovery: [...seed.recovery, ...recovery] };
  if (id === "stress") {
    const currencies = ["EUR", "USD", "GBP"];
    for (let n = 0; n < STRESS_BILLS; n++) state.invoices.push(bill(`s${n}`, seed.vendors[n % seed.vendors.length].id, currencies[n % 3], `${20 + (n % 90)}.00`, (n % 120) - 80, n % 4 ? { paymentStatus: "paid" } : {}));
  }
  return state;
}
