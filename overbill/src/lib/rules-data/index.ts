/**
 * Dated reference data used by the audit. Every entry names the year it applies to, where it comes from and when a person last
 * checked it. Entries are never applied to a later year silently: `lookupYear` reports staleness and callers must lower confidence.
 * lastVerified records the date the figure was entered/checked against the source; re-verify each January.
 */
export interface Dated { year: number; sourceUrl: string; lastVerified: string }

/** `nlCbs` is the Dutch calendar-year CPI; `euHicp` is the euro-area annual average HICP, not a Netherlands figure. */
export interface InflationEntry extends Dated { nlCbs: number; euHicp: number; euSourceUrl: string }
export const INFLATION_DATA: readonly InflationEntry[] = [
  { year: 2021, nlCbs: 2.7, euHicp: 2.6, sourceUrl: "https://www.cbs.nl/en-gb/figures/detail/83131ENG", euSourceUrl: "https://ec.europa.eu/eurostat/statistics-explained/SEPDF/cache/4176.pdf#page=3", lastVerified: "2026-12-14" },
  { year: 2022, nlCbs: 10.0, euHicp: 8.4, sourceUrl: "https://www.cbs.nl/en-gb/figures/detail/83131ENG", euSourceUrl: "https://ec.europa.eu/eurostat/statistics-explained/SEPDF/cache/4176.pdf#page=3", lastVerified: "2026-12-14" },
  { year: 2023, nlCbs: 3.8, euHicp: 5.4, sourceUrl: "https://www.cbs.nl/en-gb/figures/detail/83131ENG", euSourceUrl: "https://ec.europa.eu/eurostat/statistics-explained/SEPDF/cache/4176.pdf#page=3", lastVerified: "2026-12-14" },
  { year: 2024, nlCbs: 3.3, euHicp: 2.4, sourceUrl: "https://www.cbs.nl/en-gb/figures/detail/83131ENG", euSourceUrl: "https://ec.europa.eu/eurostat/statistics-explained/SEPDF/cache/4176.pdf#page=3", lastVerified: "2026-12-14" },
  { year: 2025, nlCbs: 3.3, euHicp: 2.1, sourceUrl: "https://www.cbs.nl/en-gb/news/2026/03/inflation-rate-3-3-percent-in-2025", euSourceUrl: "https://ec.europa.eu/eurostat/statistics-explained/SEPDF/cache/4176.pdf#page=3", lastVerified: "2026-12-14" },
];

/** EU gas prices per MWh (European Commission, Quarterly Report on European Gas Markets Q4 2025). EU averages, not a Dutch or TTF-only series. */
export interface GasPriceEntry extends Dated { wholesaleEur: number; householdEur: number }
const GAS_SOURCE = "https://webgate.ec.europa.eu/circabc-ewpp/d/d/workspace/SpacesStore/21315070-127f-47e4-a3c9-fdefd09bf820/download";
export const GAS_PRICE_DATA: readonly GasPriceEntry[] = [
  { year: 2023, wholesaleEur: 41, householdEur: 113, sourceUrl: GAS_SOURCE, lastVerified: "2026-12-22" },
  { year: 2024, wholesaleEur: 34, householdEur: 104, sourceUrl: GAS_SOURCE, lastVerified: "2026-12-22" },
  { year: 2025, wholesaleEur: 36, householdEur: 109, sourceUrl: GAS_SOURCE, lastVerified: "2026-12-22" },
];

export interface EigenRisicoEntry extends Dated { amountEur: string }
export const EIGEN_RISICO_DATA: readonly EigenRisicoEntry[] = [
  { year: 2025, amountEur: "385", sourceUrl: "https://www.rijksoverheid.nl/onderwerpen/zorgverzekering/eigen-risico-zorgverzekering", lastVerified: "2026-11-29" },
  { year: 2026, amountEur: "385", sourceUrl: "https://www.rijksoverheid.nl/onderwerpen/zorgverzekering/eigen-risico-zorgverzekering", lastVerified: "2026-11-29" },
];

/** Statutory interest (wettelijke rente) on consumer debts, percent per year. Changes by decree; re-check each January and July. */
export interface InterestEntry extends Dated { consumerPct: number }
export const INTEREST_DATA: readonly InterestEntry[] = [
  { year: 2026, consumerPct: 4, sourceUrl: "https://www.wieringa-advocaten.nl/nl/weblog/2026/01/05/wettelijke-rente-en-wettelijke-handelsrente-per-1-januari-2026/", lastVerified: "2026-12-22" },
];

export interface BikStaffelEntry extends Dated {
  /** Marginal bands: `upTo` is the cumulative upper bound of the band (null = no limit), `pct` the percentage applied inside it. */
  bands: readonly { upTo: number | null; pct: string }[];
  minimumEur: string;
  maximumEur: string;
}
export const BIK_STAFFEL_DATA: readonly BikStaffelEntry[] = [
  {
    year: 2026,
    bands: [{ upTo: 2500, pct: "0.15" }, { upTo: 5000, pct: "0.10" }, { upTo: 10000, pct: "0.05" }, { upTo: 200000, pct: "0.01" }, { upTo: null, pct: "0.005" }],
    minimumEur: "40", maximumEur: "6775",
    sourceUrl: "https://wetten.overheid.nl/BWBR0018919", lastVerified: "2026-11-29",
  },
];

export interface YearLookup<T extends Dated> {
  /** Entry for exactly the requested year, else the nearest earlier one (stale), else null. */
  entry: T | null;
  /** True when no entry exists for the requested year: the figure is from an older year and must not be presented as current. */
  stale: boolean;
}

export function lookupYear<T extends Dated>(data: readonly T[], year: number): YearLookup<T> {
  const exact = data.find((e) => e.year === year);
  if (exact) return { entry: exact, stale: false };
  const older = data.filter((e) => e.year < year).sort((a, b) => b.year - a.year)[0];
  return { entry: older ?? null, stale: older !== undefined };
}

export const ALL_RULES_DATA: readonly Dated[] = [...INFLATION_DATA, ...EIGEN_RISICO_DATA, ...BIK_STAFFEL_DATA, ...INTEREST_DATA];

/** Entries whose lastVerified is more than `maxMonths` before `reference` (ISO date). Deterministic: the clock is passed in. */
export function staleEntries(reference: string, maxMonths = 12, data: readonly Dated[] = ALL_RULES_DATA): Dated[] {
  const ref = new Date(`${reference}T00:00:00Z`);
  const cutoff = new Date(Date.UTC(ref.getUTCFullYear(), ref.getUTCMonth() - maxMonths, ref.getUTCDate()));
  return data.filter((e) => new Date(`${e.lastVerified}T00:00:00Z`) < cutoff);
}
