/** The search-facing sections. No imports on purpose: the proxy, the root layout, robots and the sitemap all read this. */
export const SEO_SECTIONS = ["tools", "check", "guides", "templates"] as const;
export type SeoSection = (typeof SEO_SECTIONS)[number];
export const SEO_SLUGS = ["expired-promo-rate", "duplicate-charge", "eob-provider-mismatch", "28-day-billing-cycle"] as const;
export type SeoSlug = (typeof SEO_SLUGS)[number];

export const SEO_PATHS: string[] = SEO_SECTIONS.flatMap((s) => [`/${s}`, ...SEO_SLUGS.map((slug) => `/${s}/${slug}`)]);
/** Exactly the pages above. Anything else under a section is an ordinary missing page. */
export const isSeoPath = (path: string) => SEO_PATHS.includes(path);
export const isMissingSeoPath = (path: string) => SEO_SECTIONS.some((s) => path.startsWith(`/${s}/`)) && !isSeoPath(path);
