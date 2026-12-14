"use client";

import Link from "next/link";
import { useMemo } from "react";
import { ContractWindow } from "@/components/ui/domain-icons";
import { contractCountdowns } from "@/lib/contract-end";
import { useAppState } from "@/lib/data/store";
import { cn } from "@/lib/cn";

/** Quiet countdown for contracts that end soon, so a one-month notice window is not missed. Hidden when nothing is near. */
export function ContractCountdown() {
  const state = useAppState();
  const items = useMemo(() => contractCountdowns(state.vendors), [state.vendors]);
  if (!items.length) return null;
  return (
    <section aria-label="Contracts ending soon" className="bg-card px-4 py-3 text-sm" data-testid="contract-countdown">
      <h2 className="flex items-center gap-2 text-xs font-semibold text-muted-foreground"><ContractWindow className="size-4" aria-hidden />Contracts ending soon</h2>
      <ul className="mt-1">
        {items.slice(0, 4).map((c) => (
          <li key={c.vendorId} className={cn(c.urgent && "font-medium")}>
            <Link href={`/vendors/${c.vendorId}`} className="inline-flex min-h-11 items-center hover:underline">{c.message}</Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
