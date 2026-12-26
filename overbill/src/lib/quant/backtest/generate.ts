/**
 * Seeded synthetic bills with known, injected errors. A case is one invoice, the vendor's earlier invoices, and the truth: which check
 * should fire and how much money was really wrong. Clean cases carry realistic month-to-month wobble, so a detector that fires on
 * ordinary noise is caught as a false positive. Same seed, same case, on every machine.
 */
import type { Invoice } from "../../types";
import { D } from "../../audit/money";
import { ctx, invoice, line, monthly } from "../../audit/eval/fixtures";
import type { AuditContext } from "../../audit/types";
import { rng } from "../stats-core";

export type Kind = "clean" | "clean_volatile" | "arithmetic" | "duplicate_invoice" | "price_hike" | "price_hike_volatile" | "unexpected_fee" | "tax_error";
export const KINDS: Kind[] = ["clean", "clean_volatile", "arithmetic", "duplicate_invoice", "price_hike", "price_hike_volatile", "unexpected_fee", "tax_error"];
/** The rule a correct audit reports for each kind. */
export const EXPECTED_RULE: Record<Exclude<Kind, "clean" | "clean_volatile">, string> = { arithmetic: "arithmetic", duplicate_invoice: "duplicate_invoice", price_hike: "price_history", price_hike_volatile: "price_history", unexpected_fee: "unexpected_fee", tax_error: "tax" };

export interface Case { seed: number; kind: Kind; inv: Invoice; context: AuditContext; /** Money that was really wrong, decimal string; "0.00" for a clean bill. */ injected: string }

const money = (v: number) => v.toFixed(2);

export function makeCase(seed: number, kind: Kind): Case {
  const r = rng(seed * 7919 + KINDS.indexOf(kind) * 104729 + 13);
  const base = 40 + Math.floor(r() * 460);                    // 40 to 500
  const wobble = kind === "clean_volatile" || kind === "price_hike_volatile" ? 0.06 + r() * 0.05 : 0.004 + r() * 0.03; // 0.4 % to 3.4 % month-to-month; a noisy vendor is 6 % to 11 %
  const months = 6 + Math.floor(r() * 7);                     // 6 to 12 earlier bills
  const prices = Array.from({ length: months }, () => money(base * (1 + (r() - 0.5) * 2 * wobble)));
  const history = monthly(prices, { year: 2025, startMonth: 1, vendorName: "Acme Ltd" });
  const last = history[history.length - 1];
  const nextMonth = months + 1, y = 2025 + Math.floor((nextMonth - 1) / 12), m = ((nextMonth - 1) % 12) + 1, mm = String(m).padStart(2, "0");
  const dates = { date: `${y}-${mm}-01`, dueDate: `${y}-${mm}-28`, createdAt: 1000 };
  const usual = base * (1 + (r() - 0.5) * wobble);
  let inv = invoice({ ...dates, vendorName: "Acme Ltd", lines: [line("Monthly plan", "1", money(usual))] });
  let injected = 0;

  if (kind === "price_hike" || kind === "price_hike_volatile") {
    const k = 0.03 + r() * 0.40;                              // 3 % to 43 % above the usual: the small ones are hard on purpose
    inv = invoice({ ...dates, vendorName: "Acme Ltd", lines: [line("Monthly plan", "1", money(usual * (1 + k)))] });
    injected = usual * k;
  } else if (kind === "arithmetic") {
    const over = 5 + Math.floor(r() * 40);
    const l = line("Monthly plan", "2", money(usual / 2));    // line total below is wrong on purpose
    const bad = { ...l, total: money(D(l.total).plus(over).toNumber()) };
    inv = invoice({ ...dates, vendorName: "Acme Ltd", lines: [bad] });
    injected = over;
  } else if (kind === "unexpected_fee") {
    const fee = 15 + Math.floor(r() * 60);
    inv = invoice({ ...dates, vendorName: "Acme Ltd", lines: [line("Monthly plan", "1", money(usual)), line("Incassokosten", "1", money(fee), { kind: "fee" })] });
    injected = fee;
  } else if (kind === "tax_error") {
    const extra = 6 + Math.floor(r() * 30);
    const clean = invoice({ ...dates, vendorName: "Acme Ltd", lines: [line("Monthly plan", "1", money(usual))] });
    inv = { ...clean, taxAmount: money(D(clean.taxAmount).plus(extra).toNumber()), total: money(D(clean.total).plus(extra).toNumber()) };
    injected = extra;
  } else if (kind === "duplicate_invoice") {
    inv = { ...last, id: `dup-${seed}`, createdAt: last.createdAt + 5000 };
    injected = D(last.total).toNumber();
  }
  return { seed, kind, inv, context: ctx([...history], undefined, `${y}-${mm}-20`), injected: money(injected) };
}

/** Net size of the hike as a share of the usual, for recall by size. */
export const hikeOf = (c: Case): number => (c.kind === "price_hike" ? Number(c.injected) / Number(c.inv.lineItems[0].unitPrice) / (1 / (1 + 0)) : 0);

/** `n` cases of every kind with consecutive seeds starting at `from`. */
export function makeSuite(n: number, from = 1): Case[] { return KINDS.flatMap((k) => Array.from({ length: n }, (_, i) => makeCase(from + i, k))); }
