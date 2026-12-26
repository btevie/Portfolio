"use client";

import Link from "next/link";
import { Lock } from "lucide-react";
import { checkoutUrl, type Feature } from "@/lib/license";
import { markCheckoutStarted, useCan } from "@/lib/license-store";

const COPY: Record<Feature, { title: string; body: string }> = {
  "dispute-send": { title: "Send and follow up with Premium", body: "Premium opens or shares your dispute note. Copying and tracking are free." },
  "dispute-pack": { title: "The printable dispute pack is part of Premium", body: "A one-page pack with the evidence, ready to attach or print." },
  "bank-track": { title: "Tracking from a bank match is part of Premium", body: "One tap from a matched payment. Adding by hand is free." },
  "part-pay": { title: "Paying part of a bill is part of Premium", body: "Record what you paid and keep the rest held." },
  "outlook": { title: "The spending outlook is part of Premium", body: "What your bills will likely cost, and which vendors changed their prices. Price warnings on each bill stay free." },
  "business-tools": { title: "This business tool is part of Premium", body: "Bank statement check, month-end close, books, quotes and supplier statements. Your bills, warnings and backups stay free." },
  "line-decide": { title: "Deciding line by line is part of Premium", body: "Mark each line to pay, hold or dispute." },
  "forensics": { title: "Forensic analysis is part of Premium", body: "Billing patterns, contract limits and claim records. Bill checks stay free." },
};

/** The paid part itself, or the card that offers it. Everything shows while the paywall is off. */
export function ProOnly({ feature, className, children }: { feature: Feature; className?: string; children: React.ReactNode }) {
  return useCan(feature) ? <>{children}</> : <UpgradeCard feature={feature} className={className} />;
}

/** Shown where a free person reaches a paid step, right after they've seen what was found. */
export function UpgradeCard({ feature, className }: { feature: Feature; className?: string }) {
  const c = COPY[feature];
  return (
    <div role="note" className={`rounded-xl border border-border bg-muted/50 p-4 ${className ?? ""}`}>
      <p className="flex items-center gap-2 text-sm font-semibold"><Lock className="size-4 text-muted-foreground" aria-hidden />{c.title}</p>
      <p className="mt-1 max-w-prose text-sm text-muted-foreground">{c.body}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <Link href={checkoutUrl()} onClick={() => markCheckoutStarted()} className="inline-flex h-11 items-center rounded-full bg-primary px-4 text-sm font-medium text-primary-foreground">See Premium</Link>
        <Link href="/settings?tab=plan" className="inline-flex h-11 items-center rounded-lg px-4 text-sm font-medium text-primary hover:underline">I have a key</Link>
      </div>
    </div>
  );
}
