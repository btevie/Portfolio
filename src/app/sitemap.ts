import type { MetadataRoute } from "next";

export default function sitemap(): MetadataRoute.Sitemap {
  const site = process.env.OVERBILL_PUBLIC_URL?.replace(/\/$/, "");
  if (!site) return [];
  return ["", "/pricing", "/how-it-works", "/privacy", "/terms", "/help"].map((p) => ({ url: `${site}${p}` }));
}
