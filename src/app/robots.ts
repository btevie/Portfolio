import type { MetadataRoute } from "next";
import { SEO_SECTIONS } from "@/lib/seo/routes";

const PUBLIC = ["/$", "/pricing", "/how-it-works", "/methodology", "/privacy", "/terms", "/help", "/llms.txt", ...SEO_SECTIONS.flatMap((s) => [`/${s}$`, `/${s}/`])];

export default function robots(): MetadataRoute.Robots {
  const site = process.env.OVERBILL_PUBLIC_URL?.replace(/\/$/, "");
  return { rules: { userAgent: "*", allow: PUBLIC, disallow: "/" }, ...(site ? { sitemap: `${site}/sitemap.xml` } : {}) };
}
