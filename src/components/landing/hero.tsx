"use client";
import dynamic from "next/dynamic";
import { useState } from "react";
import type { Account } from "@/components/landing/hero-account";
import { GlobalDrop } from "@/components/global-drop";
import { motion } from "framer-motion";
import Link from "next/link";
import { Calculator, FileText, ShieldCheck } from "lucide-react";
import { HeroDrop } from "@/components/landing/hero-drop";
import { PhoneMock } from "@/components/landing/phone";
import { ThemeToggle } from "@/components/theme-toggle";
import { FeedbackLink } from "@/components/feedback-link";
import { setDemoLaunched, useDemoLaunched } from "@/lib/demo-flag";
import { ParallaxRoot } from "@/components/landing/parallax";
import { HERO_SUMMARY, HERO_TRUST } from "@/components/landing/copy";

const HeroAccount = dynamic(() => import("@/components/landing/hero-account").then((m) => m.HeroAccount), { ssr: false });

const LINES = [["Catch", "the"], ["overcharge"], ["before", "you", "pay", "it."]];
const NAV = [["How it works", "/how-it-works", ""], ["Pricing", "/pricing", ""], ["Privacy", "/privacy", ""]] as const;
const TRUST = [[Calculator, HERO_TRUST[0]], [ShieldCheck, HERO_TRUST[1]], [FileText, HERO_TRUST[2]]] as const;

export function Hero() {
  const launched = useDemoLaunched();
  const [account, setAccount] = useState<Account>({ signedUp: false, sample: false });
  // Nothing waits: the drop button is usable the moment the page paints. (Delays here once held it back for a full second.)
  const rise = (delay: number) => ({ initial: false as const, animate: { opacity: 1, y: 0 }, transition: { delay: delay * 0 } });
  return (
    <div className="bg-background text-foreground [font-family:var(--font-display),system-ui,sans-serif]">
    <GlobalDrop />
    <HeroAccount onAccount={setAccount} />
    <ParallaxRoot className="relative min-h-dvh overflow-hidden">
      {/* Desktop: the colour panel on the right holds the sign-in links and the proof card */}
      <div aria-hidden className="bg-muted px-back absolute top-[30px] right-0 bottom-0 hidden w-[34%] rounded-t-3xl lg:block" />
      <div className="absolute top-[30px] right-0 z-20 hidden w-[34%] items-center justify-end gap-3 px-8 pt-8 lg:flex">
        <ThemeToggle className="size-10 rounded-full text-foreground" />
        <Link href="/log-in" className="px-4 py-3 text-base font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">Log in</Link>
        <Link href="/sign-up" className="px-4 py-3 text-base font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">Sign up</Link>
      </div>
      <PhoneMock variant="desktop" />

      <div className="relative z-10 flex flex-col px-5 pt-7 pb-8 sm:px-10 lg:min-h-dvh lg:w-[58%] lg:pr-6 lg:pb-0 lg:pl-14 lg:pt-8">
        <motion.header initial={{ opacity: 0, y: -12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5 }} className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-10">
            <Link href="/" className="flex min-h-11 items-center gap-2.5" aria-label="Overbill home">
              {/* eslint-disable-next-line @next/next/no-img-element -- small local icon */}
              <img src="/owl.png" alt="" width={36} height={36} className="size-9 object-contain" />
              <span className="text-2xl font-semibold tracking-tight max-[359px]:hidden">Overbill</span>
            </Link>
            <nav aria-label="Site" className="hidden items-center gap-6 text-base font-medium text-muted-foreground lg:flex">
              {NAV.map(([l, h, c]) => <Link key={h} href={h} className={`inline-flex min-h-11 items-center whitespace-nowrap hover:text-foreground ${c}`}>{l}</Link>)}
            </nav>
          </div>
          <div className="flex items-center gap-1 lg:hidden"><ThemeToggle className="size-11 rounded-full" /><Link href="/log-in" className="inline-flex h-11 items-center px-3 text-sm font-medium whitespace-nowrap text-muted-foreground underline-offset-4 hover:underline">Log in</Link><Link href="/sign-up" className="inline-flex h-11 items-center px-3 text-sm font-medium whitespace-nowrap text-muted-foreground underline-offset-4 hover:underline">Sign up</Link></div>
        </motion.header>

        <div id="top" className="flex flex-col justify-center py-8 lg:flex-1">
          <h1 className="-ml-[0.03em] text-[2.5rem] leading-[1.08] font-semibold tracking-tight sm:text-6xl lg:text-5xl xl:text-[3.75rem]">
            {LINES.map((line, li) => (
              <span key={li} className="block">
                {line.map((w, i) => (
                  <motion.span key={w + i} className="mr-[0.25em] inline-block"
                    initial={false} animate={{ opacity: 1, y: 0 }}>{w}</motion.span>
                ))}
              </span>
            ))}
          </h1>
          <motion.p {...rise(0.85)} className="mt-5 max-w-[46ch] text-lg leading-relaxed text-muted-foreground sm:text-xl">
            {HERO_SUMMARY} The dispute note is written for you.
          </motion.p>

          <motion.div {...rise(1)} className="mt-8 max-w-[34rem] sm:mt-10">
            <HeroDrop signedUp={account.signedUp} />
            {launched && account.sample
              ? <p className="mt-2 flex flex-wrap items-center gap-x-3 text-sm text-muted-foreground">Sample bills are loaded in this browser. <button type="button" onClick={() => { void import("@/lib/data/store").then((s) => { s.actions.removeSample(); setDemoLaunched(false); }); }} className="inline-flex min-h-11 cursor-pointer items-center font-semibold text-foreground underline underline-offset-2">Clear sample data</button></p>
              : null}
          </motion.div>
        </div>

        {/* Mobile: the same picture, in a card under the text */}
        <motion.div {...rise(0.3)} className="bg-muted relative mt-4 h-[540px] overflow-hidden rounded-3xl sm:h-[620px] lg:hidden"><PhoneMock variant="mobile" /></motion.div>

        <nav aria-label="Footer" className="mt-6 flex flex-wrap gap-x-5 text-sm text-muted-foreground lg:mt-0 lg:pb-6">
          {[["How it works", "/how-it-works"], ["Pricing", "/pricing"], ["Help", "/help"], ["Your data", "/data"], ["Privacy", "/privacy"], ["Terms", "/terms"]].map(([l, h]) => <Link key={h} href={h} className="inline-flex min-h-11 min-w-11 items-center justify-center hover:text-foreground">{l}</Link>)}
          <FeedbackLink className="inline-flex min-h-11 min-w-11 items-center justify-center hover:text-foreground" />
        </nav>
      </div>
    </ParallaxRoot>

      <section aria-label="What you get" className="relative z-10 bg-background px-5 py-16 sm:px-10 lg:px-14">
        <ul className="mx-auto grid max-w-5xl gap-4 text-base text-muted-foreground sm:grid-cols-3 sm:gap-6">
          {TRUST.map(([Icon, t]) => <li key={t} className="flex items-start gap-3"><Icon className="mt-1 size-5 shrink-0 text-primary" aria-hidden /><span>{t}</span></li>)}
        </ul>
      </section>
    </div>
  );
}
