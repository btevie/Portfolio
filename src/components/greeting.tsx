"use client";
import { useSyncExternalStore } from "react";
import { useAppState } from "@/lib/data/store";
import { isPersonalised, useWorkspace } from "@/lib/workspace";

const noop = () => () => {};
const partOfDay = () => { const h = new Date().getHours(); return h < 5 ? "Good evening" : h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening"; };

/** Time-of-day greeting and the person's first name. The server has no clock for the reader, so it renders a neutral line first. */
export function Greeting({ className }: { className?: string }) {
  const hello = useSyncExternalStore(noop, partOfDay, () => "Welcome back");
  const ws = useWorkspace();
  const first = useAppState().user.name?.trim().split(/\s+/)[0];
  return (
    <p className={className}>
      <span className="block text-[0.8125em] leading-tight font-normal text-muted-foreground">{isPersonalised(ws) && first ? `${hello}, back in your workspace` : hello}</span>
      <span data-private className="block truncate font-heading leading-tight font-semibold tracking-tight">{first || "Your bills"}</span>
    </p>
  );
}
