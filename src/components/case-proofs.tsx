"use client";
import Link from "next/link";
import { Disclosure } from "@/components/ui";
import { formatMoney } from "@/lib/audit/money";
import { proofCandidates, vendorMemory } from "@/lib/case-proofs";
import { actions, useAppState } from "@/lib/data/store";
import { fmtDate } from "@/lib/format";
import type { RecoveryRecord } from "@/lib/types";

export function CaseProofs({ r }: { r: RecoveryRecord }) {
  const state = useAppState();
  const all = proofCandidates(state, r);
  const picked = r.proofs ?? [];
  const has = (kind: string, id: string) => picked.some((p) => p.kind === kind && p.id === id);
  const count = all.filter((c) => has(c.kind, c.id)).length;
  if (!all.length) return null;
  return (
    <Disclosure title="Proof for this dispute" subtitle={count ? `${count} attached` : "Nothing attached"}>
      <ul className="max-h-64 divide-y divide-line overflow-y-auto">{all.map((p) => (
        <li key={`${p.kind}:${p.id}`} className="flex items-center gap-3 px-4 py-2 text-sm">
          <label className="flex min-h-11 min-w-0 flex-1 items-center gap-3">
            <input type="checkbox" className="size-4 accent-[var(--primary)]" checked={has(p.kind, p.id)} onChange={(e) => actions.setCaseProofs(r.id, e.target.checked ? [...picked, { kind: p.kind, id: p.id }] : picked.filter((x) => !(x.kind === p.kind && x.id === p.id)))} />
            <span className="min-w-0">{p.label}<span className="block text-xs text-muted-foreground">{p.detail}</span></span>
          </label>
          <Link href={p.href} className="py-2 text-xs underline underline-offset-2">Open</Link>
        </li>
      ))}</ul>
      <p className="px-4 py-2 text-xs text-muted-foreground">Attached items are listed in the dispute pack.</p>
    </Disclosure>
  );
}

/** What this vendor did on earlier cases, shown on their bills. */
export function VendorMemoryNote({ vendorId, currency }: { vendorId: string; currency: string }) {
  const state = useAppState();
  const memory = vendorMemory(state, vendorId, currency);
  if (!memory) return null;
  const m = (v: string) => formatMoney(v, currency);
  return (
    <Disclosure className="mb-4" title="Past disputes with this vendor" subtitle={`${memory.cases} case${memory.cases === 1 ? "" : "s"}, ${m(memory.recovered)} back${Number(memory.owed) > 0 ? `, ${m(memory.owed)} promised and not received` : ""}`}>
      <ul className="divide-y divide-line px-5">{memory.lines.map((l, i) => <li key={i} className="py-2 text-sm"><span className="num text-xs text-muted-foreground">{fmtDate(l.date)}</span> {l.text}</li>)}</ul>
      {!memory.lines.length && <p className="px-5 py-3 text-sm text-muted-foreground">No replies recorded yet.</p>}
    </Disclosure>
  );
}
