"use client";

import { motion } from "framer-motion";
import { ChevronRight, type LucideIcon } from "lucide-react";
import type { FormEvent, ReactNode } from "react";
import { cn } from "@/lib/cn";

/**
 * Building blocks for the settings page. One idea: a setting is a row (what it is on the left, how to change it on the right), and
 * rows that belong together share one bordered list. Nothing is a card inside a card; hairlines only mark where one row ends.
 */
export function Group({ title, description, children, onSubmit, className }: { title: string; description?: string; children: ReactNode; onSubmit?: (e: FormEvent<HTMLFormElement>) => void; className?: string }) {
  const body = "mt-3 divide-y divide-border rounded-xl bg-card";
  return (
    <section aria-label={title} className={className}>
      <h2 className="font-heading text-base font-semibold tracking-tight">{title}</h2>
      {description && <p className="mt-0.5 text-sm text-muted-foreground">{description}</p>}
      {onSubmit ? <form onSubmit={onSubmit} className={body}>{children}</form> : <div className={body}>{children}</div>}
    </section>
  );
}

/** Label and hint on the left, the control on the right; they stack on a narrow screen. */
export function Row({ label, hint, htmlFor, children, danger }: { label: string; hint?: string; htmlFor?: string; children: ReactNode; danger?: boolean }) {
  const title = cn("block text-[0.9375rem] font-semibold", danger && "text-bad");
  return (
    <div className="flex flex-col gap-3 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
      <div className="min-w-0">
        {htmlFor ? <label htmlFor={htmlFor} className={title}>{label}</label> : <p className={title}>{label}</p>}
        {hint && <p className="mt-0.5 text-sm text-muted-foreground">{hint}</p>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

type Section<T> = { value: T; label: string; about: string; icon: LucideIcon; group: string };

/** One settings row: round icon, name, a line saying what is inside, and a chevron. */
export const menuRow = "group flex min-h-16 w-full cursor-pointer items-center gap-3 px-4 py-3 text-left outline-none transition-colors first:rounded-t-xl last:rounded-b-xl hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring active:bg-muted";
export function MenuRowBody({ icon: Icon, label, about, aboutId, trailing }: { icon: LucideIcon; label: string; about?: string; aboutId?: string; trailing?: ReactNode }) {
  return (
    <>
      <span aria-hidden className="grid size-11 shrink-0 place-items-center rounded-full bg-muted transition-transform duration-200 ease-(--ease-spring) group-hover:scale-110 motion-reduce:transform-none"><Icon className="size-5" /></span>
      <span className="min-w-0 flex-1">
        <span className="block text-[0.9375rem] font-semibold">{label}</span>
        {about && <span id={aboutId} className="block text-sm text-muted-foreground">{about}</span>}
      </span>
      {trailing ?? <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />}
    </>
  );
}

/** The sections, as grouped list rows: the whole first screen on a phone, a column down the left on a wide screen. */
export function SettingsNav<T extends string>({ items, value, onChange }: { items: readonly Section<T>[]; value: T; onChange: (v: T) => void }) {
  const groups = [...new Set(items.map((i) => i.group))];
  return (
    <nav aria-label="Settings sections" className="grid gap-5">
      {groups.map((g, gi) => (
        <motion.div key={g} initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ type: "spring", stiffness: 380, damping: 30, delay: 0.08 + gi * 0.08 }}>
          <p className="mb-2 px-1 text-sm text-muted-foreground">{g}</p>
          <ul className="divide-y divide-border rounded-xl bg-card">
            {items.filter((i) => i.group === g).map((it) => (
              <li key={it.value}>
                <button type="button" aria-label={it.label} aria-describedby={`set-${it.value}`} aria-current={it.value === value ? "page" : undefined} onClick={() => onChange(it.value)}
                  className={cn(menuRow, "lg:aria-[current=page]:bg-muted lg:aria-[current=page]:[&>span:first-child]:bg-card", "[li:first-child>&]:rounded-t-xl [li:last-child>&]:rounded-b-xl [li:not(:first-child)>&]:rounded-t-none [li:not(:last-child)>&]:rounded-b-none")}>
                  <MenuRowBody icon={it.icon} label={it.label} about={it.about} aboutId={`set-${it.value}`} />
                </button>
              </li>
            ))}
          </ul>
        </motion.div>
      ))}
    </nav>
  );
}

/** Pick one of a few options. The chosen one is a raised pill that slides between them; its explanation shows underneath, once. */
export function Segmented<T extends string>({ name, label, value, options, onChange }: { name: string; label: string; value: T; options: readonly { id: T; label: string; desc: string }[]; onChange: (v: T) => void }) {
  const current = options.find((o) => o.id === value);
  return (
    <div>
      <div role="radiogroup" aria-label={label} className={cn("grid gap-1 rounded-lg bg-muted p-1", options.length === 4 ? "grid-cols-2 sm:grid-cols-4" : "grid-cols-3")}>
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
