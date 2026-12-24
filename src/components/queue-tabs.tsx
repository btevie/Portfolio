"use client";
import Link from "next/link";
import { cn } from "@/lib/cn";

const VIEWS = [
  { href: "/todo", label: "To do" },
  { href: "/triage", label: "One at a time" },
  { href: "/findings", label: "All findings" },
] as const;

/** One queue of work, three ways to look at it. Each view keeps its own address. */
export function QueueTabs({ current }: { current: (typeof VIEWS)[number]["href"] }) {
  return (
    <nav aria-label="Queue views" className="mb-4 flex flex-wrap gap-1.5">
      {VIEWS.map((v) => (
        <Link key={v.href} href={v.href} aria-current={v.href === current ? "page" : undefined} className={cn("inline-flex min-h-11 items-center rounded-full border px-4 text-sm font-medium", v.href === current ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:bg-muted/60")}>{v.label}</Link>
      ))}
    </nav>
  );
}
