"use client";
import { motion, useReducedMotion } from "framer-motion";
import Link from "next/link";
import { useState } from "react";
import { ArrowRight, Play } from "lucide-react";
import { PhoneMock } from "@/components/landing/phone";
import { ThemeToggle } from "@/components/theme-toggle";
import { Modal } from "@/components/ui";
import { Owl } from "@/components/ui/owl";

const LINES = [["Catch", "the"], ["overcharge"], ["before", "you", "pay", "it."]];
const STEPS = ["Add a bill: upload a file or paste the text.", "Overbill flags overcharged lines and shows the exact-cent proof.", "Pay it, or send the ready-made dispute note."];

export function Hero() {
  const reduce = useReducedMotion();
  const [how, setHow] = useState(false);
  return (
    <div className="relative min-h-dvh overflow-hidden bg-background text-foreground [font-family:var(--font-display),system-ui,sans-serif]">
      {/* Desktop: the colour panel sits on the right, with the hand and phone straddling its left edge */}
      <div aria-hidden className="absolute top-[30px] right-0 bottom-0 hidden w-[34%] rounded-t-[2.5rem] bg-[#12402f] lg:block">
      </div>
      <div className="absolute top-[30px] right-0 z-20 hidden w-[34%] items-center justify-end gap-3 px-8 pt-8 lg:flex">
        <ThemeToggle className="size-10 rounded-full text-white hover:bg-white/15 hover:text-white" />
        <Link href="/log-in" className="rounded-full border border-white/70 px-6 py-3 text-[15px] font-semibold text-white transition-colors hover:bg-white/10">Log in</Link>
        <Link href="/sign-up" className="rounded-full bg-white px-6 py-3 text-[15px] font-semibold text-slate-900 transition-colors hover:bg-slate-100">Sign up</Link>
      </div>
      <PhoneMock variant="desktop" />

      <div className="relative z-10 flex flex-col px-5 lg:min-h-dvh pt-7 pb-8 sm:px-10 lg:w-[58%] lg:px-14 lg:pt-8 lg:pb-0">
        <motion.header initial={{ opacity: 0, y: -12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5 }} className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-14">
          <Link href="/" className="flex min-h-11 items-center gap-2.5" aria-label="Overbill home">
            {/* eslint-disable-next-line @next/next/no-img-element -- small local icon */}
            <img src="/owl.png" alt="" width={36} height={36} className="size-9 object-contain" />
            <span className="text-2xl font-semibold tracking-tight max-[359px]:hidden">Overbill</span>
          </Link>
          <nav aria-label="Site" className="hidden items-center gap-10 text-[17px] font-medium text-muted-foreground lg:flex">
            <a href="#top" className="hover:text-foreground">Home</a>
            <button type="button" onClick={() => setHow(true)} className="cursor-pointer hover:text-foreground">How it works</button>
            <Link href="/dashboard" className="hover:text-foreground">Dashboard</Link>
          </nav>
          </div>
          <div className="flex items-center gap-1 lg:hidden"><ThemeToggle className="size-11 rounded-full" /><Link href="/log-in" className="inline-flex h-11 items-center rounded-full border px-3.5 text-sm font-semibold whitespace-nowrap">Log in</Link><Link href="/sign-up" className="inline-flex h-11 items-center rounded-full bg-primary px-3.5 text-sm font-semibold whitespace-nowrap text-primary-foreground">Sign up</Link></div>
        </motion.header>

        <div id="top" className="flex flex-col justify-center py-8 lg:flex-1">
          <div className="relative w-fit">
          <h1 className="-ml-[0.03em] text-[2.6rem] leading-[1.08] font-semibold tracking-tight sm:text-6xl xl:text-[4.25rem]">
            {LINES.map((line, li) => (
              <span key={li} className="block">
                {line.map((w, i) => (
                  <motion.span key={w + i} className="mr-[0.25em] inline-block"
                    initial={reduce ? false : { opacity: 0, y: 28 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.15 + (li * 3 + i) * 0.08, type: "spring", stiffness: 140, damping: 18 }}>{w}</motion.span>
                ))}
              </span>
            ))}
          </h1>
          </div>
          <motion.p initial={reduce ? false : { opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.85 }} className="mt-5 max-w-[40ch] text-lg leading-relaxed text-muted-foreground sm:mt-6 sm:text-xl">
            Overbill finds the overcharged line on your bill, shows the exact-cent proof, gives a plain-English verdict and drafts your dispute note. Bills are read in your browser, and we take 0% of what you get back. Free, no sign-up.
          </motion.p>

          <motion.div initial={reduce ? false : { opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 1 }} className="mt-7 grid gap-3 sm:mt-9 sm:flex sm:flex-wrap">
            <Link href="/demo?to=top" className="inline-flex h-14 items-center justify-center gap-2 rounded-full bg-primary px-7 text-base font-semibold text-primary-foreground transition-colors hover:bg-primary-hover active:scale-[0.97]"><Owl size={28} mood="scan" />See an overcharge caught</Link>
            <Link href="/invoices/new" className="group inline-flex h-14 items-center justify-center gap-2 rounded-full border bg-card px-6 text-base font-semibold text-foreground transition-colors hover:bg-muted active:scale-[0.97]">
              Check my bill<ArrowRight className="size-5 transition-transform group-hover:translate-x-1" aria-hidden />
            </Link>
            <p className="text-sm text-muted-foreground sm:basis-full">One tap: a sample bill with a real-style overcharge, the proof to the cent, and the dispute note.</p>
            <button type="button" onClick={() => setHow(true)} className="inline-flex h-14 cursor-pointer items-center justify-center gap-2 rounded-full border bg-card px-6 text-base font-semibold text-foreground transition-colors hover:bg-muted active:scale-[0.97]">
              <Play className="size-5" aria-hidden />How it works
            </button>
          </motion.div>
        </div>

        {/* Mobile: the same picture, in a card under the text */}
        <motion.div initial={reduce ? false : { opacity: 0, y: 30 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.7, delay: 0.3, ease: [0.23, 1, 0.32, 1] }}
          className="relative mt-4 h-[540px] overflow-hidden rounded-[2rem] bg-[#12402f] sm:h-[620px] lg:hidden">
          <PhoneMock variant="mobile" />
        </motion.div>

        <nav aria-label="Footer" className="mt-6 flex flex-wrap gap-x-5 text-sm text-muted-foreground lg:mt-0 lg:pb-6">
          {[["How it works", "/how-it-works"], ["Help", "/help"], ["Your data", "/data"], ["Privacy", "/privacy"], ["Terms", "/terms"]].map(([l, h]) => <Link key={h} href={h} className="inline-flex min-h-11 min-w-11 items-center justify-center hover:text-foreground">{l}</Link>)}
        </nav>
      </div>

      <Modal open={how} onClose={() => setHow(false)} title="How it works">
        <ol className="list-decimal space-y-3 pl-5 text-base">{STEPS.map((s) => <li key={s}>{s}</li>)}</ol>
        <div className="mt-5 flex flex-wrap gap-3"><Link href="/invoices/new" className="inline-flex h-11 items-center gap-2 rounded-full bg-primary px-5 text-sm font-semibold text-primary-foreground hover:bg-primary-hover">Check a bill<ArrowRight className="size-4" aria-hidden /></Link><Link href="/how-it-works" className="inline-flex h-11 items-center rounded-full border px-5 text-sm font-semibold hover:bg-muted">Read the details</Link></div>
      </Modal>
    </div>
  );
}
