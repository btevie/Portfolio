"use client";
import Link from "next/link";
import { useState } from "react";
import { Menu } from "lucide-react";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";

const LINKS = [
  ["/dashboard", "Home"], ["/invoices", "Bills"], ["/invoices/new", "Check a bill"], ["/vendors", "Vendors"],
  ["/pay-run", "Bills to pay"], ["/outlook", "Outlook"], ["/disputes", "Disputes"], ["/settings", "Settings"],
] as const;

/** The three-line button on the phone's Home header: every main screen in one list. */
export function HomeMenu() {
  const [open, setOpen] = useState(false);
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger aria-label="Open menu" className="-ml-2 grid size-11 shrink-0 cursor-pointer place-items-center rounded-full">
        <Menu className="size-5" aria-hidden />
      </SheetTrigger>
      <SheetContent side="left">
        <SheetTitle className="px-5 pt-5 text-lg font-semibold">Overbill</SheetTitle>
        <nav aria-label="All screens" className="flex flex-col px-3">
          {LINKS.map(([href, label]) => <Link key={href} href={href} onClick={() => setOpen(false)} className="flex min-h-12 items-center rounded-xl px-3 text-base font-medium hover:bg-muted">{label}</Link>)}
        </nav>
      </SheetContent>
    </Sheet>
  );
}
