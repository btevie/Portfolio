import type { MetadataRoute } from "next";
import { PUBLIC_ROUTES, siteUrl } from "@/lib/seo";

export const dynamic = "force-dynamic"; // the site address is read when asked, the same as the canonical tags

// What a crawler needs to draw the public pages. Without these it sees them unstyled.
const ASSETS = ["/_next/static/", "/_next/image", "/theme-init.js", "/tt-init.js", "/owl.png", "/logo.jpg", "/screens/hand.png"];

export default function robots(): MetadataRoute.Robots {
  const site = siteUrl();
  const allow = [...PUBLIC_ROUTES.map((r) => (r === "/" ? "/$" : r)), ...ASSETS];
  return { rules: { userAgent: "*", allow, disallow: "/" }, ...(site ? { sitemap: `${site}/sitemap.xml` } : {}) };
}
