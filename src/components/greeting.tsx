"use client";
import { useAppState } from "@/lib/data/store";
import { isPersonalised, useWorkspace } from "@/lib/workspace";


/** "Welcome back" over the person's first name. */
export function Greeting({ className, short = false }: { className?: string; /** Just "Welcome back" over the name, for the small phone header. */ short?: boolean }) {
  const ws = useWorkspace();
  const first = useAppState().user.name?.trim().split(/\s+/)[0];
  return (
    <p className={className}>
      <span className="block truncate text-[0.8125em] leading-tight font-normal text-muted-foreground">{!short && isPersonalised(ws) && first ? "Welcome back to your workspace" : "Welcome back"}{!short && <span aria-hidden> 👋</span>}</span>
      <span data-private className="block truncate text-[1.125em] leading-tight font-medium">{first || "Your bills"}</span>
    </p>
  );
}
