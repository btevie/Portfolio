"use client";

import Link from "next/link";
import { Lock } from "lucide-react";
import { checkoutUrl, type Feature } from "@/lib/license";
import { markCheckoutStarted } from "@/lib/license-store";

const COPY: Record<Feature, { title: string; body: string }> = {
  "dispute-send": { title: "Send and follow up with Pro", body: "Copying your dispute note is free. Pro opens it in your mail app, shares it, logs the case and keeps the follow-up reminders." },
  "dispute-pack": { title: "The printable dispute pack is part of Pro", body: "A one-page pack with the evidence, ready to attach or print." },
  "bank-track": { title: "Tracking this in Recovery is part of Pro", body: "Pro keeps a ledger of what you've asked back and what you've got back." },
};

/** Shown where a free person reaches a paid step, right after they've seen what was found. */
export function UpgradeCard({ feature, className }: { feature: Feature; className?: string }) {
  const c = COPY[feature];
  return (
    <div role="note" className={`rounded-xl border border-border bg-muted/50 p-4 ${className ?? ""}`}>
      <p className="flex items-center gap-2 text-sm font-semibold"><Lock className="size-4 text-muted-foreground" aria-hidden />{c.title}</p>
      <p className="mt-1 max-w-prose text-sm text-muted-foreground">{c.body}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <Link href={checkoutUrl()} onClick={() => markCheckoutStarted()} className="inline-flex h-11 items-center rounded-full bg-primary px-4 text-sm font-medium text-primary-foreground">See Pro</Link>
        <Link href="/settings?tab=plan" className="inline-flex h-11 items-center rounded-lg px-4 text-sm font-medium text-primary hover:underline">I have a key</Link>
      </div>
    </div>
  );
}
