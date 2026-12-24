/** The only routes meant for search engines. Everything else (the app, the vault, bills, exports, the API) stays out. */
export const PUBLIC_ROUTES = ["/", "/pricing", "/how-it-works", "/methodology", "/privacy", "/terms", "/help"] as const;
export type PublicRoute = (typeof PUBLIC_ROUTES)[number];

/** The site's own address, or undefined when it is not configured or is not a web address. */
export function siteUrl(raw: string | undefined = process.env.OVERBILL_PUBLIC_URL): string | undefined {
  try {
    const u = new URL(raw ?? "");
    return u.protocol === "https:" || u.protocol === "http:" ? u.href.replace(/\/$/, "") : undefined;
  } catch { return undefined; }
}

/** Metadata for a public page: indexable, with a canonical address when the site's own address is known. */
export function publicPage(path: PublicRoute) {
  const site = siteUrl();
  return { robots: { index: true, follow: true }, ...(site ? { alternates: { canonical: `${site}${path}` } } : {}) };
}

/** `headers()` source that matches every path except the public pages, robots.txt and the sitemap. */
export const NOINDEX_SOURCE = `/((?!(?:${PUBLIC_ROUTES.slice(1).map((r) => r.slice(1)).join("|")}|robots\\.txt|sitemap\\.xml)$|$).*)`;
