"use client";
import { useSyncExternalStore } from "react";
import { Button, Card } from "@/components/ui";
import { activeProfile, chooseProfile, PROFILES, resetProfile, type ProfileId } from "@/lib/data/profiles";
import { entityIdle } from "@/lib/data/entity-store";
import { flushSave } from "@/lib/data/store";

const never = () => () => {};
const useProfile = () => useSyncExternalStore(never, activeProfile, () => null);

async function open(id: ProfileId | null) {
  flushSave(); // pending changes belong to the profile being left
  await entityIdle(); // data kept in IndexedDB is written in the background: wait for it before leaving
  if (chooseProfile(id)) window.location.assign("/dashboard");
}

/** Shown on every screen while a sandbox is open. */
export function SandboxBar() {
  const id = useProfile();
  if (!id) return null;
  return (
    <div role="note" data-testid="sandbox-banner" data-no-print className="mx-5 flex flex-wrap items-center justify-between gap-x-3 rounded-lg bg-warn-bg px-3 py-1 text-xs text-warn sm:mx-6 lg:mx-10 lg:mt-4">
      <span><strong>Sandbox: {PROFILES.find((p) => p.id === id)!.label}.</strong> Your own data is untouched.</span>
      <button type="button" onClick={() => void open(null)} className="min-h-11 cursor-pointer font-semibold underline underline-offset-2">Back to my data</button>
    </div>
  );
}

export function SandboxPicker() {
  const id = useProfile();
  return (
    <Card className="space-y-3 p-4">
      <h2 className="text-base font-semibold">Sandbox</h2>
      <p className="text-sm text-muted-foreground">Try things on fictional data kept apart from yours, in this tab only. Not available while the lock is on.</p>
      <div className="flex flex-wrap gap-2">
        {PROFILES.map((p) => <Button key={p.id} title={p.hint} aria-pressed={id === p.id} onClick={() => void open(p.id)}>Open {p.label.toLowerCase()}</Button>)}
        {id && <Button onClick={() => { flushSave(); void entityIdle().then(() => { resetProfile(id); window.location.reload(); }); }}>Reset this sandbox</Button>}
        {id && <Button variant="primary" onClick={() => void open(null)}>Back to my data</Button>}
      </div>
    </Card>
  );
}
