"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/cn";

const TABS = [{ href: "/invoices", label: "Bills" }, { href: "/vendors", label: "Vendors & trends" }, { href: "/subscriptions", label: "Subscriptions" }];

/** One "Bills" area: invoices first; vendors (with price history) and subscriptions as quieter views of the same bills. */
export function BillsTabs() {
  const path = usePathname();
  return (
    <nav aria-label="Bills views" className="mb-4 inline-flex rounded-full bg-muted p-1">
      {TABS.map((t) => {
        const active = path === t.href || path.startsWith(t.href + "/");
        return <Link key={t.href} href={t.href} aria-current={active ? "page" : undefined} className={cn("inline-flex min-h-9 items-center pointer-coarse:min-h-11 whitespace-nowrap rounded-full px-[0.875rem] text-sm font-medium sm:px-5", active ? "bg-card shadow-xs" : "text-muted-foreground")}>{t.label}</Link>;
      })}
    </nav>
  );
}
