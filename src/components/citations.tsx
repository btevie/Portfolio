"use client";
import Link from "next/link";
import { useEffect } from "react";
import { cn } from "@/lib/utils";
import type { Citation } from "@/lib/citations";

const EVENT = "overbill:cite";
/** Asks the invoice page to open the right tab, scroll to the cited element and flash it. */
export const jumpToSource = (anchor: string) => window.dispatchEvent(new CustomEvent(EVENT, { detail: anchor }));

/** Listens for `jumpToSource`. `show` makes sure the element is on screen first (for example by switching tab). */
export function useSourceJump(show: () => void) {
  useEffect(() => {
    const on = (e: Event) => {
      const id = (e as CustomEvent<string>).detail;
      show();
      // Wait one frame so a tab that was hidden has been laid out.
      requestAnimationFrame(() => {
        const el = document.getElementById(id);
        if (!el) return;
        el.scrollIntoView({ block: "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
        el.classList.remove("cited"); void el.offsetWidth; el.classList.add("cited");
        setTimeout(() => el.classList.remove("cited"), 2600);
      });
    };
    window.addEventListener(EVENT, on);
    return () => window.removeEventListener(EVENT, on);
  }, [show]);
}

const chip = "inline-flex min-h-11 max-w-full cursor-pointer items-center gap-1.5 rounded-full bg-muted px-3 py-1 text-left text-xs outline-none ring-1 ring-border transition-colors hover:bg-primary-soft/50 focus-visible:ring-2 focus-visible:ring-ring";

/** Each citation as a chip: the label, then the exact figure. Click jumps to the line, date or total; terms and earlier bills open their page. */
export function CiteChips({ citations, className }: { citations: Citation[]; className?: string }) {
  if (!citations.length) return null;
  return (
    <ul aria-label="Where to check this" className={cn("flex flex-wrap gap-1.5", className)} data-testid="citations">
      {citations.map((c, i) => (
        <li key={`${c.kind}-${i}`} className="min-w-0 max-w-full">
          {c.href ? <Link href={c.href} className={chip}><b className="font-semibold">{c.label}</b><span className="num truncate text-muted-foreground">{c.detail}</span></Link>
            : <button type="button" onClick={() => c.anchor && jumpToSource(c.anchor)} className={chip}><b className="font-semibold">{c.label}</b><span className="num truncate text-muted-foreground">{c.detail}</span></button>}
        </li>
      ))}
    </ul>
  );
}
