import type { Rule } from "../audit/types";
import { activePacks } from "./detect";
import { hospitalityFindings } from "./hospitality";
import { logisticsFindings } from "./logistics";
import { payloadFindings } from "./payload";
import { usageFindings } from "./usage";

export { activePacks } from "./detect";
export { NICHE_PACKS, type NichePackId, type NicheTerms, type StructuredPayload } from "./types";

/** Niche packs for the bills they apply to. An ordinary bill gets back an empty list after one cheap text test. */
export const nicheRules: Rule = (inv, ctx) => {
  const packs = activePacks(inv, ctx.vendor);
  if (!packs.size) return [];
  return [
    ...(packs.has("payload") ? payloadFindings(inv) : []),
    ...(packs.has("usage") ? usageFindings(inv, ctx) : []),
    ...(packs.has("logistics") ? logisticsFindings(inv, ctx) : []),
    ...(packs.has("hospitality") ? hospitalityFindings(inv, ctx) : []),
  ];
};
