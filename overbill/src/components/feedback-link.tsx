"use client";
import { useState } from "react";
import { FEEDBACK_EMAIL, feedbackHref } from "@/lib/feedback";

/** Opens a pre-filled email with the app version and browser basics. Built on click, so it reflects the current screen. */
export function FeedbackLink({ className, children = "Send feedback" }: { className?: string; children?: React.ReactNode }) {
  const [clicked, setClicked] = useState(false);
  // A mailto link does nothing on a device with no mail app, so the address is also shown once it is pressed.
  return (
    <>
      <a href={`mailto:${FEEDBACK_EMAIL}?subject=Overbill%20beta%20feedback`} onClick={(e) => { e.currentTarget.href = feedbackHref(); setClicked(true); }} className={className}>{children}</a>
      <span role="status" className="basis-full text-sm empty:hidden">{clicked ? <>No email app opened? Write to <span className="select-all font-semibold">{FEEDBACK_EMAIL}</span></> : null}</span>
    </>
  );
}
