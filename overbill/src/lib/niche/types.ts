/**
 * Niche audit packs: specialised checks that run only on bills they apply to. A pack runs when the person switched it on for the
 * vendor (`NicheTerms.packs`), or when the bill itself shows it applies (a structured payload attached, demurrage lines, a service
 * charge ...). Every figure is an integer in the bill's minor unit; nothing here leaves the browser.
 */
export type NichePackId = "payload" | "usage" | "logistics" | "hospitality";
export const NICHE_PACKS: readonly NichePackId[] = ["payload", "usage", "logistics", "hospitality"];

/** A machine-readable payment or invoice document kept with a bill, to compare with what the bill shows. */
export type PayloadKind = "swiss-qr" | "iso20022" | "einvoice";
export const MAX_PAYLOADS = 3;
export const MAX_PAYLOAD_CHARS = 400_000;
export interface StructuredPayload { kind: PayloadKind; text: string; name?: string }

export interface DemurrageTier { /** First chargeable day of the tier (1 = the first day after free time). */ fromDay: number; /** Last day of the tier; none = open ended. */ toDay?: number; /** Rate per day, decimal string in the bill's currency. */ rate: string }
export interface NicheTerms {
  /** Packs the person switched on for this vendor even when the bill does not announce them. */
  packs?: NichePackId[];
  /** Packs switched off for this vendor. */
  off?: NichePackId[];
  usage?: {
    /** Prepaid money left at the bill date (decimal string, bill currency). */
    prepaidBalance?: string;
    /** Prepaid units left (hours, credits, minutes ...), priced at the overage line's own unit price. */
    prepaidUnits?: string;
    /** Percent growth in billed quantity that is worth a question. Default 50. */
    jumpPct?: number;
    /** Smallest quantity step that is worth a question. Default 3. */
    jumpMin?: number;
    /** The agreement allows tier repricing back to the start of the period. */
    retroactiveAllowed?: boolean;
  };
  logistics?: {
    freeDays?: number;
    /** The first day of the movement counts as day 1. Default: it does not. */
    countStartDay?: boolean;
    /** Days that do not count (public holidays, weekends the contract skips), YYYY-MM-DD. */
    skipDates?: string[];
    /** Skip Saturdays and Sundays. */
    skipWeekends?: boolean;
    tiers?: DemurrageTier[];
    charter?: {
      blockHourRate?: string;
      /** Cost words that are billed on to you at cost. When given, any other pass-through-looking line is questioned. */
      passThrough?: string[];
      /** Cost words the block-hour rate already covers. */
      included?: string[];
      /** Most the vendor may add on top of pass-through costs, in percent. */
      markupCapPct?: string;
    };
  };
  hospitality?: {
    /** ISO country code of the place the service was supplied. */
    country?: string;
    /** Your own VAT rates for this country, replacing the built-in table. Dated, per kind of supply. */
    vatRates?: { from?: string; to?: string; kind: "accommodation" | "food" | "drink"; rates: string[] }[];
  };
}
