import type { Metadata } from "next";
import type { ReactNode } from "react";
import { FeedbackLink } from "@/components/feedback-link";
import { ThemeToggle } from "@/components/theme-toggle";
import { TOPICS, type Answer } from "@/lib/seo/content";
import { SEO_SLUGS, type SeoSection, type SeoSlug } from "@/lib/seo/routes";

// Plain <a> on purpose throughout: next/link would prefetch the app and its engine from a search page.
/* eslint-disable @next/next/no-html-link-for-pages */

const SECTION: Record<SeoSection, string> = { tools: "Free calculators", check: "Bill checks", guides: "Guides", templates: "Letter templates" };
const FOOTER = [...Object.entries(SECTION).map(([s, label]) => [label, `/${s}`]), ["How it works", "/how-it-works"], ["Pricing", "/pricing"], ["Privacy", "/privacy"], ["Terms", "/terms"]];
const KEY = { tools: "tool", check: "check", guides: "guide", templates: "template" } as const;
const LINK = "font-semibold text-primary underline";

export const seoMetadata = (section: SeoSection, slug?: SeoSlug): Metadata => {
  const page = slug ? TOPICS[slug][KEY[section]] : null;
  return { title: page?.title ?? SECTION[section], description: page?.intro, robots: { index: true, follow: true }, alternates: { canonical: slug ? `/${section}/${slug}` : `/${section}` } };
};

export function SeoShell({ title, intro, children }: { title: string; intro: string; children: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col bg-white text-foreground dark:bg-background">
      <header className="mx-auto flex w-full max-w-2xl items-center justify-between gap-3 px-5 py-5">
        <a href="/" className="flex min-h-11 items-center gap-2.5" aria-label="Overbill home">
          {/* eslint-disable-next-line @next/next/no-img-element -- small local icon */}
          <img src="/owl.png" alt="" width={36} height={36} decoding="async" className="size-9 object-contain" />
          <span className="text-xl font-semibold tracking-tight">Overbill</span>
        </a>
        <div className="flex items-center gap-1.5">
          <ThemeToggle className="size-11 rounded-full" />
          <a href="/dashboard" className="inline-flex h-11 items-center rounded-full bg-primary px-4 text-sm font-semibold whitespace-nowrap text-primary-foreground hover:bg-primary-hover">Open app</a>
        </div>
      </header>
      <main className="mx-auto w-full max-w-2xl flex-1 px-5 pt-8 pb-16">
        <h1 className="text-3xl leading-tight font-semibold tracking-tight text-balance sm:text-4xl">{title}</h1>
        <p className="mt-4 text-lg leading-relaxed text-muted-foreground">{intro}</p>
        <div className="mt-8 space-y-10">{children}</div>
      </main>
      <footer className="border-t px-5 py-8 text-sm text-muted-foreground">
        <nav aria-label="Footer" className="mx-auto flex max-w-2xl flex-wrap gap-x-6 gap-y-3">
          {FOOTER.map(([label, href]) => <a key={href} href={href} className="inline-flex min-h-11 items-center hover:text-foreground">{label}</a>)}
          <FeedbackLink className="inline-flex min-h-11 items-center hover:text-foreground" />
        </nav>
      </footer>
    </div>
  );
}

export function Answers({ items }: { items: Answer[] }) {
  return items.map(({ q, a }) => (
    <section key={q}>
      <h2 className="text-xl font-semibold tracking-tight">{q}</h2>
      <p className="mt-2 text-lg leading-relaxed">{a}</p>
    </section>
  ));
}

/** The other three pages on the same subject. */
export function Related({ slug, from }: { slug: SeoSlug; from: SeoSection }) {
  return (
    <nav aria-label="Related" className="rounded-xl border p-5">
      <p className="font-semibold">{TOPICS[slug].name}</p>
      <ul className="mt-2 space-y-1">
        {(Object.keys(KEY) as SeoSection[]).filter((s) => s !== from).map((s) => (
          <li key={s}><a className={`inline-flex min-h-11 items-center ${LINK}`} href={`/${s}/${slug}`}>{TOPICS[slug][KEY[s]].title}</a></li>
        ))}
      </ul>
    </nav>
  );
}

export function SectionIndex({ section, intro }: { section: SeoSection; intro: string }) {
  return (
    <SeoShell title={SECTION[section]} intro={intro}>
      <ul className="divide-y rounded-xl border">
        {SEO_SLUGS.map((slug) => (
          <li key={slug} className="px-5 py-3">
            <a className={`inline-flex min-h-11 items-center ${LINK}`} href={`/${section}/${slug}`}>{TOPICS[slug][KEY[section]].title}</a>
            <p className="text-muted-foreground">{TOPICS[slug][KEY[section]].intro}</p>
          </li>
        ))}
      </ul>
    </SeoShell>
  );
}
