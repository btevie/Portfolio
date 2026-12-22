"use client";
import { useState } from "react";
import { Card, SectionHeader } from "@/components/ui";
import { RULE_META } from "@/lib/audit/engine";
import { formatMoney } from "@/lib/audit/money";
import { copySensitive } from "@/lib/clipboard";
import { useAudited } from "@/lib/data/hooks";
import { vendorMemory, type VendorMemory } from "@/lib/vendor-memory";

const money = (list: VendorMemory["back"]) => list.map((m) => formatMoney(m.amount, m.currency)).join(" and ");

/** The figures and past wording for one vendor, from the person's own history. */
export function VendorMemoryLines({ memory }: { memory: VendorMemory }) {
  const [copied, setCopied] = useState("");
  return (
    <div className="space-y-2 text-sm">
      {memory.back.length > 0 && <p>You have got <strong className="num">{money(memory.back)}</strong> back from them.</p>}
      {memory.reply && <p>They answered in about <strong>{memory.reply.days} day{memory.reply.days === 1 ? "" : "s"}</strong> ({memory.reply.cases} case{memory.reply.cases === 1 ? "" : "s"}).</p>}
      {memory.worked.map((w) => (
        <details key={w.id} className="rounded-lg bg-muted p-3">
          <summary className="min-h-9 cursor-pointer font-medium">Worked before: {formatMoney(w.back.amount, w.back.currency)} back</summary>
          <p className="mt-1 text-xs text-muted-foreground">{w.title}. Check the amounts, dates and bill number before reusing it.</p>
          <p className="mt-2 text-xs whitespace-pre-wrap">{w.message}</p>
          <button type="button" className="mt-1 min-h-9 cursor-pointer text-xs font-medium text-primary hover:underline" onClick={() => void copySensitive(w.message).then(() => setCopied(w.id), () => setCopied(""))}>{copied === w.id ? "Copied" : "Copy this wording"}</button>
        </details>
      ))}
    </div>
  );
}

export function VendorMemoryCard({ vendorId }: { vendorId: string }) {
  const { state, audits } = useAudited();
  const memory = vendorMemory(state, audits, vendorId);
  if (!memory.flagged.length && !memory.back.length && !memory.reply) return null;
  return (
    <Card className="mb-4" data-testid="vendor-memory">
      <SectionHeader title="Your history with them" description="From your own bills and cases, on this device." />
      <div className="space-y-2 px-5 py-4">
        {memory.flagged.length > 0 && <ul className="text-sm">{memory.flagged.slice(0, 3).map((f) => <li key={f.ruleId}>{RULE_META.find((r) => r.id === f.ruleId)?.name ?? "Check"}: flagged on {f.bills} bill{f.bills === 1 ? "" : "s"}</li>)}</ul>}
        <VendorMemoryLines memory={memory} />
      </div>
    </Card>
  );
}
