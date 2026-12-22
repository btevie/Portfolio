"use client";
import { caseChain, MIN_CLOSED, type OpenStage } from "@/lib/odds/case-chain";
import { useAppState } from "@/lib/data/store";
import { Disclosure } from "@/components/ui";

const LABEL: Record<OpenStage, string> = { flagged: "Found", disputed: "Sent", vendor_responded: "Vendor replied", credit_issued: "Credit promised" };

export function CaseChainPanel() {
  const records = useAppState().recovery.filter((r) => r.source !== "demo");
  if (!records.length) return null;
  const c = caseChain(records);
  return (
    <Disclosure className="mb-3" title="How your disputes tend to end" subtitle={c.stages.length ? `From ${c.closed} closed cases` : `Appears after ${MIN_CLOSED} closed cases (${c.closed} so far)`}>
      {c.stages.length > 0 && (
        <div className="px-5 py-4 text-sm">
          <table className="num w-full">
            <thead><tr className="eyebrow text-left"><th scope="col" className="pb-1 font-semibold">From stage</th><th scope="col" className="pb-1 text-right font-semibold">End paid</th><th scope="col" className="pb-1 text-right font-semibold">Days to close</th></tr></thead>
            <tbody className="divide-y divide-line">{c.stages.map((s) => <tr key={s.stage}><th scope="row" className="py-1.5 text-left font-medium">{LABEL[s.stage]}</th><td className="py-1.5 text-right">{Math.round(s.paid * 100)}%</td><td className="py-1.5 text-right">{s.days}</td></tr>)}</tbody>
          </table>
          <p className="mt-2 text-xs text-muted-foreground">A Markov chain over your own case history, counted across all vendors. It assumes the next step depends only on the current stage. Small numbers swing a lot.</p>
        </div>
      )}
    </Disclosure>
  );
}
