import type { Metadata } from "next";
import { Hero } from "@/components/landing/hero";
import { JsonLd } from "@/components/json-ld";
import { publicPage, siteUrl } from "@/lib/seo";
import { HERO_SUMMARY, HERO_TRUST } from "@/components/landing/copy";

export const metadata: Metadata = { ...publicPage("/"), title: { absolute: "Overbill: catch the overcharge before you pay it" } };

export default function Home() {
  const site = siteUrl();
  return (
    <>
      <JsonLd id="ld-app" data={{ "@context": "https://schema.org", "@type": "SoftwareApplication", name: "Overbill", applicationCategory: "BusinessApplication", operatingSystem: "Web browser", description: HERO_SUMMARY, featureList: [...HERO_TRUST], ...(site ? { url: `${site}/` } : {}) }} />
      <Hero />
    </>
  );
}
