"use client";
import { feedbackHref } from "@/lib/feedback";

/** Opens a pre-filled email with the app version and browser basics. Built on click, so it reflects the current screen. */
export function FeedbackLink({ className, children = "Send feedback" }: { className?: string; children?: React.ReactNode }) {
  return <a href="mailto:support@overbill.app?subject=Overbill%20beta%20feedback" onClick={(e) => { e.currentTarget.href = feedbackHref(); }} className={className}>{children}</a>;
}
