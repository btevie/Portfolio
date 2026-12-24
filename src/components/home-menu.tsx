"use client";
import Link from "next/link";
import { useState } from "react";
import { Menu } from "lucide-react";
import { PHONE_MENU, route } from "@/lib/nav";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";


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
        <nav aria-label="All screens" className="flex flex-col overflow-y-auto px-3 pb-6">
          {PHONE_MENU.map((group, g) => (
            <div key={group[0]} className={g ? "mt-1 flex flex-col border-t pt-1" : "flex flex-col"}>
              {group.map((id) => <Link key={id} href={route(id).href} onClick={() => setOpen(false)} className="flex min-h-11 items-center rounded-xl px-3 text-base font-medium hover:bg-muted">{route(id).label}</Link>)}
            </div>
          ))}
        </nav>
      </SheetContent>
    </Sheet>
  );
}
