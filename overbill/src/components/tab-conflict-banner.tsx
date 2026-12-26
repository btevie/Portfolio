"use client";
import { Slot } from "@/components/ui/slot";
import { keepOtherTab, keepThisTab, useTabConflict } from "@/lib/data/store";

/** Shown when another browser tab saved while this tab still had unsaved changes. Nothing is lost until the person chooses. */
export function TabConflictBanner() {
  const c = useTabConflict();
  return (
    <Slot>{c ? <div role="alert" className="border-b border-warn-line bg-warn-bg px-4 py-2 text-center text-xs text-warn">
      <strong>Another tab saved changes while you were editing here.</strong>{" "}
      This tab now shows the other tab&rsquo;s version. Your unsaved edits from this tab are held aside.{" "}
      <button type="button" onClick={keepOtherTab} className="ml-1 inline-flex min-h-8 items-center font-semibold underline underline-offset-2">Keep the other tab&rsquo;s version</button>
      <span aria-hidden> · </span>
      <button type="button" onClick={keepThisTab} className="inline-flex min-h-8 items-center font-semibold underline underline-offset-2">Put my edits back</button>
    </div> : null}</Slot>
  );
}
