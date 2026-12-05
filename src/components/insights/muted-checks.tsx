"use client";
import { actions, useAppState } from "@/lib/data/store";
import { Button, Disclosure } from "@/components/ui";

export function MutedChecks() {
  const state = useAppState();
  const list = state.settings.exceptions;
  if (!list.length) return null;
  return (
    <Disclosure className="mb-4" title="Muted checks" subtitle={`${list.length} muted`} defaultOpen>
      <ul className="divide-y text-sm">{list.map((e) => <li key={e.id} className="flex items-center justify-between gap-3 py-2"><span>{state.vendors.find((v) => v.id === e.vendorId)?.name ?? "Removed vendor"}: {e.ruleId.replace(/_/g, " ")}</span><Button size="sm" onClick={() => actions.unmuteRule(e.id)}>Unmute</Button></li>)}</ul>
    </Disclosure>
  );
}
