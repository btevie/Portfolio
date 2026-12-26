/**
 * Ranks pages to retitle or drop from the index, from Search Console rows you exported or fetched yourself (no sign-in or network here).
 * It suggests; it changes nothing. Generative-AI rows carry no search queries, so they are judged per page like the rest.
 */
import { wilson } from "../quant/stats-core";

export type GscScope = "web" | "generativeAi";
export interface GscRow { page: string; clicks: number; impressions: number; position?: number; scope?: GscScope; /** The verified property the row came from. */ property?: string }
export interface GscCandidate { page: string; scope: GscScope; platform: string; action: "rewrite_title" | "consider_noindex"; clicks: number; impressions: number; ctrUpper: number; missedClicks: number }

export const GSC_RULES = { minImpressions: 200, deindexImpressions: 1000 };

export function platformOf(property = ""): string {
  const host = /^sc-domain:/.test(property) ? property.slice(10) : (() => { try { return new URL(property).hostname; } catch { return ""; } })();
  return ["tiktok", "instagram", "youtube", "x"].find((p) => host === `${p}.com` || host.endsWith(`.${p}.com`)) ?? "website";
}

/**
 * A page is a candidate when even the top of its 95% Wilson interval is below the typical click rate of its own scope and platform.
 * No clicks at all over many impressions suggests dropping it instead. Ranked by clicks missed against that typical rate.
 */
export function rankCandidates(rows: readonly GscRow[], rules = GSC_RULES): GscCandidate[] {
  const groups = new Map<string, GscRow[]>();
  for (const r of rows) {
    if (!(r.impressions > 0) || !(r.clicks >= 0) || r.clicks > r.impressions) continue;
    const k = `${r.scope ?? "web"}|${platformOf(r.property)}`;
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  return [...groups].flatMap(([k, list]) => {
    const [scope, platform] = k.split("|") as [GscScope, string];
    const typical = list.reduce((a, r) => a + r.clicks, 0) / list.reduce((a, r) => a + r.impressions, 0);
    return list.flatMap((r): GscCandidate[] => {
      const { hi } = wilson(r.clicks, r.impressions);
      if (r.impressions < rules.minImpressions || hi >= typical) return [];
      return [{ page: r.page, scope, platform, action: !r.clicks && r.impressions >= rules.deindexImpressions ? "consider_noindex" : "rewrite_title", clicks: r.clicks, impressions: r.impressions, ctrUpper: hi, missedClicks: Math.round(typical * r.impressions - r.clicks) }];
    });
  }).sort((a, b) => b.missedClicks - a.missedClicks || a.page.localeCompare(b.page));
}
