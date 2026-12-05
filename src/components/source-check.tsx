"use client";
import { useEffect, useState } from "react";
import { markSource } from "@/lib/extraction/source-marks";
import type { ExtractedInvoice } from "@/lib/extraction/types";
import { cn } from "@/lib/cn";

const SHOWN = 20_000;

/** For text and CSV bills: the original text with the values Overbill read highlighted in place. */
export function SourceCheck({ blob, name, extracted }: { blob?: Blob; name: string; extracted: ExtractedInvoice }) {
  const readable = !!blob && (blob.type === "text/plain" || /\.(csv|txt)$/i.test(name));
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const [full, setFull] = useState(false);
  useEffect(() => {
    if (!readable) return;
    let live = true;
    void blob!.text().then((t) => { if (live) setText(t); });
    return () => { live = false; };
  }, [blob, readable]);
  if (!readable || !text) return null;
  const cut = !full && text.length > SHOWN;
  const { segments, missing } = markSource(cut ? text.slice(0, SHOWN) : text, extracted);
  return (
    <details onToggle={(e) => setOpen(e.currentTarget.open)} className="mt-3 rounded-lg border bg-card p-3 text-sm">
      <summary className="min-h-9 cursor-pointer font-medium">Where we read these values</summary>
      {open && <>{cut && <p className="mt-2 text-xs text-muted-foreground">Showing the first {SHOWN.toLocaleString()} of {text.length.toLocaleString()} characters. <button type="button" onClick={() => setFull(true)} className="min-h-9 cursor-pointer font-medium text-primary underline">Show everything</button></p>}<pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-words text-xs leading-relaxed">
        {segments.map((s, i) => s.field ? <mark key={i} title={s.field} className={cn("rounded px-0.5 text-foreground", s.unsure ? "bg-warn-bg ring-1 ring-warn-line" : "bg-primary/15")}>{s.text}<span className="sr-only"> ({s.field}{s.unsure ? ", please check" : ""})</span></mark> : s.text)}
      </pre>
      {missing.length > 0 && <p className="mt-2 text-xs text-warn">Not found word for word in the source, so compare by eye: {missing.join(", ")}.</p>}</>}
    </details>
  );
}
