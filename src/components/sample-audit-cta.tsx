import { Owl } from "@/components/ui/owl";
import Link from "next/link";
import { ArrowRight, Upload } from "lucide-react";
import { LearnMore, TextReveal } from "@/components/ui/fx";

import { SAMPLE_AUDIT_HREF } from "@/lib/sample-href";
export { SAMPLE_AUDIT_HREF };

/**
 * Empty-state offer: value first. One tap shows a real audit on a fictional bill (exact cents, plain-English findings);
 * uploading your own bill is the next step, not a gate. The owl sits on the same green as the landing page.
 */
export function SampleAuditCard({ title = "See a real audit in seconds" }: { title?: string }) {
  return (
    <section aria-label="Try a sample audit" className="overflow-hidden rounded-2xl bg-[#12402f] text-white">
      <div className="flex flex-col items-center gap-4 p-6 text-center sm:flex-row sm:p-8 sm:text-left">
        <Owl size={88} mood="alert" sparkles={false} className="" />
        <div className="min-w-0 flex-1">
          <p className="mb-1 inline-block rounded-full bg-white/15 px-2.5 py-0.5 text-xs font-semibold">Start here</p>
          <h2 className="text-lg font-semibold tracking-tight sm:text-xl"><TextReveal text={title} /></h2>
          <p className="mt-1 text-sm text-white/80">Inspect a fictional bill, see the exact-cent finding, review its evidence and copy a ready-to-use dispute message. Sample results are not an audit of your bills.</p>
          <LearnMore href="/how-it-works" className="mt-1 !text-white">How an audit works</LearnMore>
        </div>
        <div className="grid w-full gap-2 sm:w-auto">
          <Link href={SAMPLE_AUDIT_HREF} className="group inline-flex h-12 items-center justify-center gap-2 rounded-full bg-white px-6 text-base font-semibold whitespace-nowrap text-slate-900 transition-colors hover:bg-slate-100 active:scale-[0.97]">
            Try sample data<ArrowRight className="size-4 transition-transform group-hover:translate-x-1" aria-hidden />
          </Link>
          <Link href="/invoices/new" className="inline-flex min-h-11 items-center justify-center gap-2 rounded-full px-4 text-sm font-semibold text-white/90 hover:text-white hover:underline">
            <Upload className="size-4" aria-hidden />Or audit your own bill
          </Link>
        </div>
      </div>
    </section>
  );
}
