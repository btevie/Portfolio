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
    <nav aria-label="Queue views" className="mb-4 grid max-w-2xl grid-cols-3 gap-1 rounded-full bg-card p-1">
      {VIEWS.map((v) => (
        <Link key={v.href} href={v.href} aria-current={v.href === current ? "page" : undefined} className={cn("inline-flex min-h-11 items-center justify-center whitespace-nowrap rounded-full text-center text-sm font-medium", v.href === current ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground")}>{v.label}</Link>
      ))}
    </nav>
  );
}
