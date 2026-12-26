"use client";
import { fieldClass } from "@/components/ui";
import { fmtDate } from "@/lib/format";
import { subActions, useSubStore } from "@/lib/subs/store";

/** A return or warranty end date the person sets on a bill. It joins the reminders and the calendar file. */
export function CoverDate({ invoiceId }: { invoiceId: string }) {
  const end = useSubStore().coverEnds?.[invoiceId];
  return (
    <details className="open:w-full" data-testid="cover-date">
        <summary className="mx-auto flex min-h-9 w-fit cursor-pointer list-none items-center rounded-full border border-line px-3 text-xs font-medium text-muted-foreground hover:bg-muted pointer-coarse:min-h-11 [&::-webkit-details-marker]:hidden">{end ? `Warranty ends ${fmtDate(end)}` : "+ Warranty date"}</summary>
        <div className="mt-2 space-y-2 rounded-xl bg-muted/60 p-3 text-sm">
          <label className="flex flex-wrap items-center gap-2">Return or warranty ends<input type="date" className={`${fieldClass} !w-auto`} value={end ?? ""} onChange={(e) => subActions.setCoverEnd(invoiceId, e.target.value || null)} /></label>
          <p className="text-xs text-muted-foreground">Take the date from the seller&apos;s terms or your receipt. Your legal rights may last longer. You get a reminder before it.</p>
        </div>
    </details>
  );
}
