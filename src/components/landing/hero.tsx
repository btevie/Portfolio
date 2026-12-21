"use client";
import { GlobalDrop } from "@/components/global-drop";
import { motion, useReducedMotion } from "framer-motion";
import Link from "next/link";
import { Calculator, LockKeyhole, ShieldCheck } from "lucide-react";
import { HeroDrop } from "@/components/landing/hero-drop";
import { PhoneMock } from "@/components/landing/phone";
import { ProofCard } from "@/components/landing/proof-card";
import { ThemeToggle } from "@/components/theme-toggle";
import { FeedbackLink } from "@/components/feedback-link";
import { setDemoLaunched, useDemoLaunched } from "@/lib/demo-flag";
import { actions, useAppState } from "@/lib/data/store";
import { ParallaxRoot } from "@/components/landing/parallax";

const LINES = [["Catch", "the"], ["overcharge"], ["before", "you", "pay", "it."]];
const NAV = [["How it works", "/how-it-works", ""], ["Pricing", "/pricing", ""], ["Privacy", "/privacy", ""]] as const;
const TRUST = [[ShieldCheck, "Your bill files are never uploaded"], [Calculator, "Shows the sum behind every flag"], [LockKeyhole, "Optional password lock"]] as const;

export function Hero() {
  const reduce = useReducedMotion();
  const launched = useDemoLaunched();
  const sampleLoaded = useAppState().invoices.some((i) => i.source === "demo");
  const rise = (delay: number) => ({ initial: reduce ? (false as const) : { opacity: 0, y: 14 }, animate: { opacity: 1, y: 0 }, transition: { delay } });
  return (
    <div className="bg-background text-foreground [font-family:var(--font-display),system-ui,sans-serif]">
    <GlobalDrop />
    <ParallaxRoot className="relative min-h-dvh overflow-hidden">
      {/* Desktop: the colour panel on the right holds the sign-in links and the proof card */}
      <div aria-hidden className="grain-gradient px-back absolute top-[30px] right-0 bottom-0 hidden w-[34%] rounded-t-[2.5rem] lg:block" />
      <div className="absolute top-[30px] right-0 z-20 hidden w-[34%] items-center justify-end gap-3 px-8 pt-8 lg:flex">
        <ThemeToggle className="size-10 rounded-full text-white hover:bg-white/15 hover:text-white" />
        <Link href="/log-in" className="rounded-full bg-white/15 px-6 py-3 text-[15px] font-semibold text-white transition-colors hover:bg-white/25">Log in</Link>
        <Link href="/sign-up" className="rounded-full bg-white px-6 py-3 text-[15px] font-semibold text-slate-900 transition-colors hover:bg-slate-100">Sign up</Link>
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
          <div className="flex items-center gap-1 lg:hidden"><ThemeToggle className="size-11 rounded-full" /><Link href="/log-in" className="inline-flex h-11 items-center rounded-full border px-3.5 text-sm font-semibold whitespace-nowrap">Log in</Link><Link href="/sign-up" className="inline-flex h-11 items-center rounded-full bg-primary px-3.5 text-sm font-semibold whitespace-nowrap text-primary-foreground">Sign up</Link></div>
        </motion.header>

        <div id="top" className="flex flex-col justify-center py-8 lg:flex-1">
          <h1 className="-ml-[0.03em] text-[2.5rem] leading-[1.08] font-semibold tracking-tight sm:text-6xl lg:text-5xl xl:text-[3.75rem]">
            {LINES.map((line, li) => (
              <span key={li} className="block">
                {line.map((w, i) => (
                  <motion.span key={w + i} className="mr-[0.25em] inline-block"
                    initial={reduce ? false : { opacity: 0, y: 28 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.15 + (li * 3 + i) * 0.08, type: "spring", stiffness: 140, damping: 18 }}>{w}</motion.span>
                ))}
              </span>
            ))}
          </h1>
          <motion.p {...rise(0.85)} className="mt-5 max-w-[46ch] text-lg leading-relaxed text-muted-foreground sm:text-xl">
            Overbill checks every line to the exact cent for overcharges, duplicates and billing leaks. It reads your bills in your browser: no file uploads, no account needed.
          </motion.p>

          <motion.div {...rise(1)} className="mt-8 max-w-[34rem] sm:mt-10">
            <HeroDrop />
            {launched && sampleLoaded
              ? <p className="mt-2 flex flex-wrap items-center gap-x-3 text-sm text-muted-foreground">Sample bills are loaded in this browser. <button type="button" onClick={() => { actions.removeSample(); setDemoLaunched(false); }} className="inline-flex min-h-11 cursor-pointer items-center font-semibold text-foreground underline underline-offset-2">Clear sample data</button></p>
              : null}
            <ul className="mt-12 grid gap-4 pt-2 text-sm text-muted-foreground sm:grid-cols-3 sm:gap-6">
              {TRUST.map(([Icon, t]) => <li key={t} className="flex items-start gap-2"><Icon className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden /><span>{t}</span></li>)}
            </ul>
          </motion.div>
        </div>

        {/* Mobile: the same picture, in a card under the text */}
        <motion.div {...rise(0.3)} className="grain-gradient relative mt-4 h-[540px] overflow-hidden rounded-[2rem] sm:h-[620px] lg:hidden"><PhoneMock variant="mobile" /></motion.div>

        <nav aria-label="Footer" className="mt-6 flex flex-wrap gap-x-5 text-sm text-muted-foreground lg:mt-0 lg:pb-6">
          {[["How it works", "/how-it-works"], ["Pricing", "/pricing"], ["Help", "/help"], ["Your data", "/data"], ["Privacy", "/privacy"], ["Terms", "/terms"]].map(([l, h]) => <Link key={h} href={h} className="inline-flex min-h-11 min-w-11 items-center justify-center hover:text-foreground">{l}</Link>)}
          <FeedbackLink className="inline-flex min-h-11 min-w-11 items-center justify-center hover:text-foreground" />
        </nav>
      </div>
    </ParallaxRoot>

      <section aria-label="Example audit" className="relative z-10 bg-background px-5 py-20 sm:px-10 lg:px-14">
        <div className="mx-auto grid max-w-5xl items-center gap-8 lg:grid-cols-2">
          <div>
            <h2 className="text-3xl font-semibold tracking-tight text-balance sm:text-4xl">See the proof, to the cent</h2>
            <p className="mt-3 max-w-[44ch] text-lg leading-relaxed text-muted-foreground">Every flag shows billed against expected, the exact difference and a dispute note you can copy and send.</p>
          </div>
          <div className="grain-gradient rounded-[2rem] p-4 sm:p-8"><ProofCard className="relative z-[1] mx-auto max-w-md rounded-3xl bg-card p-7 sm:p-9" /></div>
        </div>
      </section>
    </div>
  );
}
