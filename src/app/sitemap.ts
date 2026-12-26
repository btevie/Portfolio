import type { MetadataRoute } from "next";
import { SEO_PATHS } from "@/lib/seo/routes";

export default function sitemap(): MetadataRoute.Sitemap {
  const site = process.env.OVERBILL_PUBLIC_URL?.replace(/\/$/, "");
  if (!site) return [];
  return ["", "/pricing", "/how-it-works", "/methodology", "/privacy", "/terms", "/help", ...SEO_PATHS].map((p) => ({ url: `${site}${p}` }));
}
