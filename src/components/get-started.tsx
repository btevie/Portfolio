"use client";
import Link from "next/link";
import { useSyncExternalStore } from "react";
import { Check, Circle, X } from "lucide-react";
import { useVendorStats } from "@/lib/data/hooks";
import { GET_STARTED_EVENT, getStartedVisible, hideGetStarted } from "@/lib/get-started";
import { startSteps } from "@/lib/get-started-steps";
import { StepProgress } from "@/components/ui/step-progress";
function GetStartedList({ steps }: { steps: { label: string; done: boolean; href: string }[] }) {
  const visible = useSyncExternalStore(
    (cb) => { window.addEventListener(GET_STARTED_EVENT, cb); return () => window.removeEventListener(GET_STARTED_EVENT, cb); },
    getStartedVisible,
    () => false,
  );
  const done = steps.filter((s) => s.done).length;
  if (!visible || done === steps.length) return null;
  return (
    <section aria-label="Get started" className="flex flex-wrap items-center gap-x-6 gap-y-1 rounded-xl bg-card px-4 py-3">
      <div className="w-full sm:w-56"><p className="mb-1 text-sm font-semibold">Get started <span className="num font-normal text-muted-foreground">{done} of {steps.length}</span></p><StepProgress done={done} total={steps.length} label="Get started progress" /></div>
      <ul className="order-last flex w-full flex-col sm:order-none sm:w-auto sm:flex-1 sm:flex-row sm:flex-wrap sm:gap-x-5">
        {steps.map((s) => (
          <li key={s.label}><Link href={s.href} className="inline-flex min-h-11 items-center gap-2 text-sm text-muted-foreground hover:text-foreground sm:min-h-9">
            {s.done ? <Check className="size-4 text-ok" aria-hidden /> : <Circle className="size-4" aria-hidden />}<span className={s.done ? "line-through" : ""}>{s.label}</span>
          </Link></li>
        ))}
      </ul>
      <button type="button" aria-label="Hide get started" onClick={hideGetStarted} className="ml-auto grid size-11 sm:size-9 cursor-pointer place-items-center rounded-full text-muted-foreground hover:bg-muted"><X className="size-4" aria-hidden /></button>
    </section>
  );
}


/** The first steps. Lives on the Bills page, where the first step (check an invoice) happens. Hidden once done or dismissed. */
export function GetStarted() {
  const { state } = useVendorStats();
  return <GetStartedList steps={startSteps(state)} />;
}
