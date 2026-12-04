"use client";

import { motion } from "framer-motion";
import type { LucideIcon } from "lucide-react";
import type { FormEvent, ReactNode } from "react";
import { InfoTip } from "@/components/ui/info-tip";
import { cn } from "@/lib/cn";

/**
 * Building blocks for the settings page. One idea: a setting is a row (what it is on the left, how to change it on the right), and
 * rows that belong together share one bordered list. Nothing is a card inside a card; hairlines only mark where one row ends.
 */
export function Group({ title, description, children, onSubmit, className }: { title: string; description?: string; children: ReactNode; onSubmit?: (e: FormEvent<HTMLFormElement>) => void; className?: string }) {
  const body = "divide-y divide-border rounded-xl border border-border bg-card";
  return (
    <section aria-label={title} className={className}>
      <h2 className="flex items-center gap-1 font-heading text-base font-semibold tracking-tight">{title}{description && <InfoTip label={title}>{description}</InfoTip>}</h2>
      {onSubmit ? <form onSubmit={onSubmit} className={cn(body, "mt-3")}>{children}</form> : <div className={cn(body, "mt-3")}>{children}</div>}
    </section>
  );
}

/** Label and hint on the left, the control on the right; they stack on a narrow screen. */
export function Row({ label, hint, htmlFor, children, danger }: { label: string; hint?: string; htmlFor?: string; children: ReactNode; danger?: boolean }) {
  return (
    <div className="flex flex-col gap-3 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
      <div className="min-w-0">
        <span className="flex items-center gap-1">{htmlFor ? <label htmlFor={htmlFor} className={cn("text-sm font-medium", danger && "text-bad")}>{label}</label> : <p className={cn("text-sm font-medium", danger && "text-bad")}>{label}</p>}{hint && <InfoTip label={label}>{hint}</InfoTip>}</span>
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

/** The section switcher: a column down the left on a wide screen, a 2 x 2 grid on a phone. The highlight slides to the section you pick. */
export function SettingsNav<T extends string>({ items, value, onChange }: { items: readonly { value: T; label: string; icon: LucideIcon }[]; value: T; onChange: (v: T) => void }) {
  return (
    <nav aria-label="Settings sections" className="lg:sticky lg:top-20 lg:self-start">
      <ul className="grid grid-cols-2 gap-1 lg:grid-cols-1">
        {items.map((it) => {
          const active = it.value === value;
          return (
            <li key={it.value}>
              <button type="button" aria-current={active ? "page" : undefined} onClick={() => onChange(it.value)}
                className={cn("relative flex min-h-11 w-full cursor-pointer items-center gap-2.5 rounded-lg px-3 text-left text-sm font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring", active ? "text-foreground" : "text-muted-foreground hover:text-foreground")}>
                {active && <motion.span layoutId="settings-nav-pill" aria-hidden className="absolute inset-0 rounded-lg bg-muted" transition={{ type: "spring", stiffness: 500, damping: 40 }} />}
                <it.icon className="relative size-4 shrink-0" aria-hidden />
                <span className="relative">{it.label}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/** Pick one of a few options. The chosen one is a raised pill that slides between them; its explanation shows underneath, once. */
export function Segmented<T extends string>({ name, label, value, options, onChange }: { name: string; label: string; value: T; options: readonly { id: T; label: string; desc: string }[]; onChange: (v: T) => void }) {
  const current = options.find((o) => o.id === value);
  return (
    <div>
      <div role="radiogroup" aria-label={label} className="grid grid-cols-3 gap-1 rounded-lg bg-muted p-1">
        {options.map((o) => {
          const active = o.id === value;
          return (
            <label key={o.id} className={cn("relative flex min-h-10 cursor-pointer items-center justify-center rounded-md px-3 text-sm font-medium transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring", active ? "text-foreground" : "text-muted-foreground hover:text-foreground")}>
              <input type="radio" name={name} className="sr-only" checked={active} onChange={() => onChange(o.id)} />
              {active && <motion.span layoutId={`${name}-pill`} aria-hidden className="absolute inset-0 rounded-md bg-card ring-1 ring-border" transition={{ type: "spring", stiffness: 500, damping: 40 }} />}
              <span className="relative">{o.label}</span>
            </label>
          );
        })}
      </div>
      {current && <p className="mt-3 text-sm text-muted-foreground" aria-live="polite">{current.desc}</p>}
    </div>
  );
}
