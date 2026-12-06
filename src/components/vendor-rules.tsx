"use client";
import { Trash2 } from "lucide-react";
import { actions } from "@/lib/data/store";
import { useAppState } from "@/lib/data/store";
import { describeRule, suggestRules } from "@/lib/vendor-rules";
import { Button, Card, Disclosure, SectionHeader } from "@/components/ui";

/** Shown only when the same correction has repeated: one click saves it as a rule for this vendor. */
export function VendorRuleSuggestions({ vendorId }: { vendorId: string }) {
  const state = useAppState();
  const found = suggestRules(state, vendorId);
  if (!found.length) return null;
  return (
    <Card className="mt-4">
      <SectionHeader title="You keep doing this" />
      <ul className="divide-y divide-line">
        {found.map((s) => (
          <li key={s.key} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-sm">
            <span className="min-w-0">{s.title}<span className="block text-xs text-muted-foreground">{s.detail}</span></span>
            <Button size="sm" onClick={() => ("rule" in s ? actions.saveVendorRule(s.rule) : actions.addVendorException(s.vendorId, s.mute, "Saved as a vendor rule"))}>Save as vendor rule</Button>
          </li>
        ))}
      </ul>
    </Card>
  );
}

export function SavedVendorRules({ vendorId }: { vendorId: string }) {
  const rules = (useAppState().vendorRules ?? []).filter((r) => r.vendorId === vendorId);
  return (
    <Disclosure title="Saved rules" subtitle={rules.length ? `${rules.length} applied to new bills` : "None yet"}>
      {rules.length ? (
        <ul className="divide-y divide-line">{rules.map((r) => (
          <li key={r.id} className="flex items-center justify-between gap-3 px-5 py-3 text-sm"><span>{describeRule(r)}</span>
            <button type="button" aria-label={`Remove rule: ${describeRule(r)}`} onClick={() => actions.removeVendorRule(r.id)} className="grid size-9 cursor-pointer place-items-center rounded-md text-muted-foreground hover:bg-canvas hover:text-bad"><Trash2 className="size-4" aria-hidden /></button></li>
        ))}</ul>
      ) : <p className="px-5 py-4 text-sm text-muted-foreground">Repeat a correction on two bills and Overbill offers to save it here.</p>}
    </Disclosure>
  );
}
