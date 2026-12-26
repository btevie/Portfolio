import type { ContractRate, ISODate } from "../types";

/** Rates in force on a bill's date (both ends included): promo prices first, then newest start. ISO days compare as text, so no timezone is involved. */
export const ratesOn = (rates: ContractRate[], date: ISODate): ContractRate[] =>
  rates.filter((r) => (!r.validFrom || date >= r.validFrom) && (!r.validTo || date <= r.validTo))
    .sort((a, b) => Number(!!b.promo) - Number(!!a.promo) || (b.validFrom ?? "").localeCompare(a.validFrom ?? ""));
