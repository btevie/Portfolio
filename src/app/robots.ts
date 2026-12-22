import type { MetadataRoute } from "next";

const PUBLIC = ["/$", "/pricing", "/how-it-works", "/methodology", "/privacy", "/terms", "/help"];

export default function robots(): MetadataRoute.Robots {
  const site = process.env.OVERBILL_PUBLIC_URL?.replace(/\/$/, "");
  return { rules: { userAgent: "*", allow: PUBLIC, disallow: "/" }, ...(site ? { sitemap: `${site}/sitemap.xml` } : {}) };
}
