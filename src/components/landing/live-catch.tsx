"use client";
import { AnimatePresence, animate, motion, useInView, useReducedMotion } from "framer-motion";
import { AlertTriangle, Check, Pause, Play } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { D, formatMoney, round2 } from "@/lib/audit/money";
import { cn } from "@/lib/cn";

/** A made-up bill being checked, on the phone in the hero: it arrives, is scanned, one line is caught, the sum counts up and the note is written. */
const gross = (rate: string) => round2(D("8").times(D(rate)).times(D("1.21")));
const DELTA = gross("95").minus(gross("85"));
const eur = (v: number | string) => formatMoney(Number(v).toFixed(2), "EUR");

const LINES = [
  { name: "Payroll run", detail: "1 × €120.00", amount: "120.00" },
  { name: "Bookkeeping", detail: "8 h × €95.00", amount: "760.00", caught: true },
  { name: "VAT filing", detail: "1 × €75.00", amount: "75.00" },
];
const NOTE = `Our letter says €85.00/h, not €95.00. Please correct the difference of ${eur(DELTA.toString())}.`;

// How long each step stays: bill lands, scan, catch, note, hold.
const STEPS = [900, 1500, 1500, 2600, 2600];
const SPRING = { type: "spring", stiffness: 260, damping: 22 } as const;

export function LiveCatch() {
  const still = useReducedMotion();
  const box = useRef<HTMLDivElement>(null);
  const seen = useInView(box);
  const [paused, setPaused] = useState(false);
  const [tick, setTick] = useState({ step: 0, run: 0 });
  const step = still ? STEPS.length - 1 : tick.step;

  useEffect(() => {
    if (still || paused || !seen) return;
    const t = setTimeout(() => setTick(({ step, run }) => step === STEPS.length - 1 ? { step: 0, run: run + 1 } : { step: step + 1, run }), STEPS[tick.step]);
    return () => clearTimeout(t);
  }, [tick, still, paused, seen]);

  const caught = step >= 2;
  return (
    <div ref={box} className="absolute inset-x-0 top-[5.2%] bottom-0 text-slate-900 [container-type:inline-size]">
      <p className="sr-only">Example with made-up data: Overbill checks a bill from Meridian Accounting, finds bookkeeping billed above the agreed rate, a difference of {eur(DELTA.toString())}, and writes the dispute note.</p>
      <div aria-hidden className="flex h-full flex-col gap-[3.5cqw] p-[5cqw] text-[4.6cqw] leading-snug">
        <p className="flex items-center gap-[2cqw] font-semibold">
          <motion.img key={caught ? "found" : "looking"} src="/owl.png" alt="" className="size-[11cqw] object-contain" initial={still ? false : { scale: 0.6, rotate: -12 }} animate={{ scale: 1, rotate: 0 }} transition={{ type: "spring", stiffness: 400, damping: 10 }} />
          {caught ? "Found something" : step === 1 ? "Checking every line…" : "New bill"}
        </p>

        <motion.div key={tick.run} initial={still ? false : { y: "-12%", opacity: 0, rotate: -4 }} animate={{ y: 0, opacity: 1, rotate: 0 }} transition={SPRING} className="relative overflow-hidden rounded-[5cqw] bg-white p-[4cqw] shadow-sm">
          <p className="font-semibold">Meridian Accounting</p>
          <p className="mb-[2cqw] text-[3.8cqw] text-slate-500">Invoice MA-313 · made-up data</p>
          {LINES.map((l) => (
            <motion.div key={l.name} animate={l.caught && caught && !still ? { x: [0, -6, 5, -3, 0] } : { x: 0 }} transition={{ duration: 0.4 }}
              className={cn("-mx-[2cqw] flex items-center justify-between rounded-[3cqw] px-[2cqw] py-[1.8cqw] transition-colors duration-300", l.caught && caught && "bg-amber-100 ring-2 ring-amber-500")}>
              <span>{l.name}<span className="block text-[3.6cqw] text-slate-500">{l.detail}</span></span>
              <span className="flex items-center gap-[1.5cqw] font-semibold tabular-nums">
                {eur(l.amount)}
                <span className="flex w-[5cqw] justify-center">
                  {l.caught && caught ? <AlertTriangle className="size-[5cqw] text-amber-600" /> : !l.caught && step >= 1 ? <Check className="size-[5cqw] text-emerald-600" /> : null}
                </span>
              </span>
            </motion.div>
          ))}
          {step === 1 && <motion.span className="absolute inset-x-0 h-[18%] border-b-2 border-blue-600 bg-gradient-to-b from-transparent to-blue-500/25" initial={{ top: "-18%" }} animate={{ top: "100%" }} transition={{ duration: 1.4, ease: "easeInOut" }} />}
        </motion.div>

        <AnimatePresence>
          {caught && (
            <motion.div key="sum" initial={still ? false : { scale: 0.7, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ opacity: 0 }} transition={SPRING} className="rounded-[5cqw] bg-blue-600 p-[4cqw] text-center text-white">
              <p className="text-[3.8cqw]">Possible overcharge</p>
              <p className="text-[13cqw] leading-tight font-semibold tabular-nums"><Rolling to={Number(DELTA.toString())} still={!!still} /></p>
            </motion.div>
          )}
          {step >= 3 && (
            <motion.div key="note" initial={still ? false : { y: 24, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ opacity: 0 }} transition={SPRING} className="rounded-[5cqw] bg-white p-[4cqw] shadow-sm">
              <p className="text-[3.8cqw] font-semibold text-slate-500">Dispute note, written for you</p>
              <p className="mt-[1cqw]">
                {NOTE.split(" ").map((w, i) => <motion.span key={i} initial={still ? false : { opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.2 + i * 0.07, duration: 0.15 }}>{w} </motion.span>)}
              </p>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
      {!still && (
        <button type="button" onClick={() => setPaused((p) => !p)} aria-label={paused ? "Play the example" : "Pause the example"} className="absolute right-0 bottom-[1%] z-30 grid size-11 cursor-pointer place-items-center">
          <span className="grid size-6 place-items-center rounded-full bg-slate-900/60 text-white">
          {paused ? <Play className="size-3" aria-hidden /> : <Pause className="size-3" aria-hidden />}
          </span>
        </button>
      )}
    </div>
  );
}

/** The sum rolls up from zero as it appears. */
function Rolling({ to, still }: { to: number; still: boolean }) {
  const [n, setN] = useState(still ? to : 0);
  useEffect(() => {
    if (still) return;
    const c = animate(0, to, { duration: 0.9, ease: "easeOut", onUpdate: setN });
    return () => c.stop();
  }, [to, still]);
  return <>{eur(n)}</>;
}
