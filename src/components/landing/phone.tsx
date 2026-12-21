"use client";
import { motion, useReducedMotion } from "framer-motion";
import Image from "next/image";

/** A phone drawn in code, in a hand, showing Overbill's real first screen. */
export function PhoneMock({ variant = "desktop" }: { variant?: "desktop" | "mobile" }) {
  const reduce = useReducedMotion();
  return (
    <div className={variant === "desktop" ? "absolute top-[calc(51%-0.526*min(53vw,85vh,768px))] right-[calc(36vw-0.5425*min(53vw,85vh,768px))] z-10 hidden w-[min(53vw,85vh,768px)] lg:block" : "absolute right-[-58px] -bottom-6 z-[1] w-[410px] sm:right-0 sm:w-[470px] lg:hidden"}>
      {/* Held straight and still: a tilted or moving layer is resampled by the browser, which blurs the small text on the screen */}
      <motion.div className={variant === "desktop" ? "px-stage" : undefined} initial={reduce ? false : { opacity: 0, y: 60 }} animate={{ opacity: 1, y: 0 }} transition={{ type: "spring", stiffness: 90, damping: 16, delay: 0.25 }}>
        <div className={variant === "desktop" ? "px-card relative aspect-[3/4] w-full" : "relative aspect-[3/4] w-full"}>
          {/* A crisp phone, drawn in code, sits behind the photographed hand so the fingers wrap in front of it */}
          <div className="absolute" style={{ left: "28%", top: "14.2%", width: "35.5%", height: "50.5%" }}>
            {/* side buttons */}
            <span aria-hidden className="absolute top-[14%] -left-[1.1%] h-[4%] w-[1.6%] rounded-l-sm bg-[#8b9099]" />
            <span aria-hidden className="absolute top-[21%] -left-[1.1%] h-[7.5%] w-[1.6%] rounded-l-sm bg-[#8b9099]" />
            <span aria-hidden className="absolute top-[30%] -left-[1.1%] h-[7.5%] w-[1.6%] rounded-l-sm bg-[#8b9099]" />
            <span aria-hidden className="absolute top-[24%] -right-[1.1%] h-[11%] w-[1.6%] rounded-r-sm bg-[#8b9099]" />
            {/* titanium frame */}
            <div className="absolute inset-0 shadow-[0_14px_30px_-12px_rgba(0,0,0,0.5)]" style={{ borderRadius: "12% / 6%", background: "linear-gradient(145deg,#6b7078 0%,#2c2f35 35%,#4a4e56 65%,#1d1f23 100%)" }}>
              {/* black bezel */}
              <div className="absolute bg-black" style={{ inset: "0.45% 0.9%", borderRadius: "11.5% / 5.7%" }}>
                {/* screen */}
                <div className="absolute overflow-hidden bg-[#e9f4ea]" style={{ inset: "0.9% 2%", borderRadius: "10.5% / 5.2%" }}>
                  <div className="absolute inset-x-0 top-0 z-10 flex h-[5.2%] items-center justify-between px-[9%] text-[0.5rem] font-semibold text-slate-900 sm:text-[0.55rem]">
                    <span>9:41</span>
                    <span className="flex items-center gap-1" aria-hidden>
                      <svg viewBox="0 0 18 12" className="h-[0.5rem]" fill="currentColor"><rect x="0" y="8" width="3" height="4" rx="0.8" /><rect x="5" y="5" width="3" height="7" rx="0.8" /><rect x="10" y="2.5" width="3" height="9.5" rx="0.8" /><rect x="15" y="0" width="3" height="12" rx="0.8" /></svg>
                      <svg viewBox="0 0 24 12" className="h-[0.5rem]" fill="none" stroke="currentColor" strokeWidth="1.2"><rect x="0.6" y="0.6" width="20" height="10.8" rx="3" /><rect x="2.4" y="2.4" width="14" height="7.2" rx="1.6" fill="currentColor" stroke="none" /><rect x="21.5" y="4" width="1.8" height="4" rx="0.9" fill="currentColor" stroke="none" /></svg>
                    </span>
                  </div>
                  {/* eslint-disable-next-line @next/next/no-img-element -- pre-sized, lossless files: sharper than the on-the-fly optimiser */}
                  <img src="/screens/home-live.png" width={1080} height={2019} alt="The Overbill dashboard: the invoice to review first, key figures and spending" decoding="async" fetchPriority={variant === "desktop" ? "high" : "auto"} className="absolute inset-x-0 top-[5.2%] h-[94.8%] w-full object-cover object-top" />
                  <span aria-hidden className="absolute top-[1.4%] left-1/2 z-20 h-[3%] w-[30%] -translate-x-1/2 rounded-full bg-black" />
                  <span aria-hidden className="absolute bottom-[1.2%] left-1/2 z-20 h-[0.6%] w-[34%] -translate-x-1/2 rounded-full bg-slate-900" />
                </div>
              </div>
            </div>
          </div>
          <Image src="/screens/hand.png" alt="A hand holding a phone" width={1536} height={2048} quality={95} priority sizes="(min-width:1024px) min(53vw, 85vh, 768px), 500px" className="pointer-events-none absolute inset-0 h-full w-full" />
          {variant === "desktop" && (
            <div aria-hidden className="px-chip absolute flex items-center gap-3 rounded-2xl bg-card py-3 pr-5 pl-3 shadow-[0_18px_40px_-14px_rgba(10,16,60,0.55)]" style={{ left: "12%", top: "43%" }}>
              <span className="grid size-9 place-items-center rounded-full bg-warn-bg text-base font-semibold text-warn">!</span>
              <span><span className="block text-sm leading-tight font-semibold text-foreground">Charged twice</span><span className="mt-0.5 block text-xs leading-tight text-muted-foreground">€338.80 · Orbit Workspace</span></span>
            </div>
          )}
        </div>
      </motion.div>
    </div>
  );
}
