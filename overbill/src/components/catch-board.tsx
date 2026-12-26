"use client";
import { IbanHold, PriceHike } from "@/components/ui/domain-icons";
import { Owl } from "@/components/ui/owl";
import { motion } from "framer-motion";
import { Activity, Calculator, CalendarClock, CalendarX, Copy, FileSearch, FileSignature, Percent, ReceiptText, type LucideIcon } from "lucide-react";
import { SPRING } from "@/components/ui";
import { formatMoney } from "@/lib/audit/money";
import { D } from "@/lib/audit/money";
import { CATCH_META, catchGroups, catchKind, type CatchKind } from "@/lib/catch-kinds";
import { cn } from "@/lib/cn";
import type { AuditFinding, Currency } from "@/lib/types";
import { useStill } from "@/lib/use-still";

export const CATCH_ICON: Record<CatchKind, LucideIcon> = {
  duplicate: Copy, price: PriceHike, tax: Percent, cycle: CalendarClock, payee: IbanHold, math: Calculator, dates: CalendarX, fee: ReceiptText, contract: FileSignature, pattern: Activity, unchecked: FileSearch,
};

/** The kind of catch a finding is, on its card: icon and words, never color alone. */
export function CatchTag({ f }: { f: AuditFinding }) {
  const k = catchKind(f), Icon = CATCH_ICON[k];
  return <span title={CATCH_META[k].means} className="inline-flex items-center gap-1 rounded-full border border-border/60 bg-muted/50 px-2 py-0.5 text-xs font-medium text-foreground"><Icon className="size-3.5 text-primary" aria-hidden />{CATCH_META[k].label}</span>;
}

function jump(id: string) {
  const el = [...document.querySelectorAll<HTMLElement>("[data-finding]")].find((e) => e.dataset.finding === id);
  el?.focus(); el?.scrollIntoView({ block: "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
}

/**
 * What kinds of problem were found on this bill, with the exact money in each. Straight from the audit's findings:
 * counts and sums only, no scores or odds. A changed payee account or a large price rise is shown plainly, not cheered.
 */
export function CatchBoard({ findings, currency }: { findings: readonly AuditFinding[]; currency: Currency }) {
  const reduce = useStill();
  const groups = catchGroups(findings);
  if (!groups.length) return null;
  const severe = groups.some((g) => g.severe);
  return (
    <section aria-label="Kinds of problem found" data-testid="catch-board" className="mb-4">
      <h2 className="mb-3 flex items-center gap-2 font-heading text-base font-semibold tracking-tight"><Owl size={26} mood={severe ? "alert" : "win"} sparkles={false} />What kind of problem</h2>
      <ul className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
        {groups.map((g, i) => {
          const Icon = CATCH_ICON[g.kind], m = CATCH_META[g.kind], money = D(g.amount).gt(0);
          return (
            <motion.li key={g.kind} initial={reduce ? false : { opacity: 0, y: 10, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ ...SPRING, delay: reduce ? 0 : i * 0.06 }}>
              <button type="button" onClick={() => jump(g.ids[0])} data-haptic={g.severe ? "warning" : "light"} data-catch={g.kind}
                className={cn("flex min-h-11 w-full cursor-pointer items-start gap-3 rounded-xl border p-3.5 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring", g.severe ? "border-bad-line bg-bad-bg/40 hover:bg-bad-bg/60" : "border-border/60 bg-card hover:bg-muted/50")}>
                <Icon className={cn("mt-0.5 size-5 shrink-0", g.severe ? "text-bad" : "text-primary")} aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline justify-between gap-3">
                    <span className="text-sm font-semibold">{m.label}{g.severe && <span className="ml-1.5 text-xs font-semibold text-bad">· check first</span>}</span>
                    <span className="num shrink-0 text-sm font-semibold">{money ? formatMoney(g.amount, currency) : `${g.count} ${g.count === 1 ? "item" : "items"}`}</span>
                  </span>
                  <span className="mt-0.5 block text-xs text-muted-foreground">{m.means}</span>
                  {money && <span className="num mt-0.5 block text-xs text-muted-foreground">{g.count} {g.count === 1 ? "finding" : "findings"}</span>}
                </span>
              </button>
            </motion.li>
          );
        })}
      </ul>
    </section>
  );
}
