/** Turns saved bills into the inputs of the level 16–18 modules. Read-only: nothing here creates or changes a finding. */
import { parseISO, DAY } from "@/lib/audit/normalize";
import { dedupeCopies } from "@/lib/data/selectors";
import { currencyDigits, toMinor } from "@/lib/engine/minor";
import { lineAmountsByCurrency } from "@/lib/quant/digits";
import type { Invoice } from "@/lib/types";
import { usable } from "@/quant/frontier3";
import { spectralCadence, type Hit } from "@/quant/level16/spectralCycle";
import { aliasDuplicates, splitPairs, type Charge } from "@/quant/level17/aliasCluster";
import { digitForensics } from "@/quant/level18/digitForensics";

const live = (all: Invoice[], currency: string) => usable(all, currency).filter((i) => !i.voided && parseISO(i.date) !== null);
const dayOf = (i: Invoice) => parseISO(i.date)! / DAY;
const centsOf = (amount: string, currency: string) => Number(toMinor(amount, currency));

/** This vendor's bills up to this one, a re-sent copy counted once. */
export function cadenceRead(inv: Invoice, all: Invoice[]) {
  const bills = dedupeCopies(live(all, inv.currency).filter((i) => i.vendorId === inv.vendorId && i.date <= inv.date)).map((g) => g.invoice);
  const hits: Hit[] = bills.map((i) => ({ id: i.id, day: dayOf(i), cents: centsOf(i.total, i.currency) }));
  return { ...spectralCadence(hits), bills };
}

/** Pairs that involve this bill, across every vendor name in its currency. */
export function aliasRead(inv: Invoice, all: Invoice[], windowDays: number) {
  const charges: Charge[] = live(all, inv.currency).map((i) => ({ id: i.id, vendorId: i.vendorId, name: i.vendorName, currency: i.currency, day: dayOf(i), cents: centsOf(i.total, i.currency) }));
  const mine = (p: { a: Charge; b: Charge }) => p.a.id === inv.id || p.b.id === inv.id;
  return { compared: charges.length, duplicates: aliasDuplicates(charges, windowDays).filter(mine), splits: splitPairs(charges).filter(mine) };
}

/** Line amounts of every bill in this currency up to this date: one vendor alone is far too small a sample. */
export function digitRead(inv: Invoice, all: Invoice[]) {
  const amounts = lineAmountsByCurrency(live(all, inv.currency).filter((i) => i.date <= inv.date))[0]?.amounts ?? [];
  return digitForensics(amounts.map((a) => centsOf(a, inv.currency)), currencyDigits(inv.currency));
}
