"use client";
import { useEffect, useRef, useState } from "react";
import { FileSearch } from "lucide-react";
import { cn } from "@/lib/cn";
import { readImage, readPdf, type Doc } from "@/components/insights/xray-viewer";
import { keepForSession, sessionFile } from "@/lib/insights/session-files";
import { matchFields, matchLines, type Box } from "@/lib/insights/xray";
import { MAX_FILE_BYTES } from "@/lib/extraction/types";
import { sniffFile, validateFile } from "@/lib/extraction/validate";
import type { Invoice } from "@/lib/types";

/** The original bill above its line items. Flagged lines are outlined where they could be located; `active` is filled in and scrolled to. */
export function BillDocument({ inv, flagged, active, visible }: { inv: Invoice; flagged: Set<string>; active: string | null; /** False while the tab is hidden, so nothing is rendered or read in the background. */ visible: boolean }) {
  const [file, setFile] = useState(() => sessionFile(inv.id));
  const [read, setRead] = useState<{ file: File; doc?: Doc; error?: string } | null>(null);
  const [error, setError] = useState("");
  const pane = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!file || !visible || read?.file === file) return;
    let alive = true;
    (/\.pdf$/i.test(file.name) ? readPdf(file) : readImage(file))
      .then((doc) => { if (alive) setRead({ file, doc }); }, () => { if (alive) setRead({ file, error: "That file couldn’t be displayed." }); });
    return () => { alive = false; };
  }, [file, visible, read]);
  const current = read && read.file === file ? read : null;
  const boxes: Record<string, Box> = current?.doc ? { ...matchLines(current.doc.rows, inv.lineItems), ...Object.fromEntries(Object.entries(matchFields(current.doc.rows, inv)).map(([k, b]) => [`field:${k}`, b])) } : {};
  useEffect(() => {
    // Scrolls inside the preview only: hovering a row must not move the page under the pointer.
    const box = active ? pane.current?.querySelector<HTMLElement>(`[data-line-box="${CSS.escape(active)}"]`) : null;
    if (box && pane.current) pane.current.scrollTo({ top: box.getBoundingClientRect().top - pane.current.getBoundingClientRect().top + pane.current.scrollTop - pane.current.clientHeight / 3 });
  }, [active, current]);

  async function attach(f: File | undefined) {
    if (!f) return;
    const problem = !/\.(pdf|png|jpe?g|webp)$/i.test(f.name) ? "Choose a PDF, PNG, JPG or WebP file." : f.size > MAX_FILE_BYTES ? `This file is ${Math.ceil(f.size / 1048576)} MB. The limit is ${Math.floor(MAX_FILE_BYTES / 1048576)} MB.` : validateFile(f) ?? (await sniffFile(f));
    if (problem) return setError(problem);
    setError(""); keepForSession(inv.id, f); setFile(f);
  }

  if (!file) return (
    <div className="mb-4">
      <label className="flex min-h-11 w-fit cursor-pointer items-center gap-2 rounded-full border border-border bg-card px-4 text-sm font-medium hover:bg-muted focus-within:ring-2 focus-within:ring-ring">
        <FileSearch className="size-4 text-primary" aria-hidden />Show these lines on the original bill
        <input type="file" className="sr-only" accept=".pdf,.png,.jpg,.jpeg,.webp" aria-label="Attach the original bill" onChange={(e) => { void attach(e.target.files?.[0]); e.target.value = ""; }} />
      </label>
      <p className="mt-1.5 text-xs text-muted-foreground">Pick the PDF or photo. It is read on this device and forgotten when you close the tab.</p>
      {error && <p role="alert" className="mt-1 text-xs text-bad">{error}</p>}
    </div>
  );
  const located = [...flagged].filter((id) => boxes[id]).length;
  return (
    <section aria-label="Original bill" data-testid="bill-document" className="mb-4 rounded-xl border border-[var(--card-edge)] bg-card p-3">
      <p role="status" className="mb-2 text-xs text-muted-foreground">{!current ? "Reading your bill on this device…" : current.error ? current.error : active && !boxes[active] ? "That line couldn’t be located on the bill." : located ? "Point at or tap a flagged line to find it on the bill." : "None of the flagged lines could be located on this bill."}</p>
      {current?.doc && <div ref={pane} className="max-h-[45vh] space-y-2 overflow-auto rounded-lg bg-muted p-2 sm:max-h-[55vh]">
        {current.doc.pages.map((src, n) => (
          <div key={n} className="relative mx-auto max-w-2xl">
            {/* eslint-disable-next-line @next/next/no-img-element -- a page rendered in memory */}
            <img src={src} alt={`Page ${n + 1} of the original bill`} className="w-full bg-white" />
            {Object.entries(boxes).filter(([id, b]) => b.page === n + 1 && (flagged.has(id) || active === id)).map(([id, b]) => (
              <div key={id} aria-hidden data-line-box={id} data-active={active === id} className={cn("pointer-events-none absolute rounded-sm border-2 border-warn transition-[background-color,box-shadow] duration-150 motion-reduce:transition-none", active === id && "bg-warn/20 ring-2 ring-warn")}
                style={{ left: `${b.x * 100 - 0.5}%`, top: `${b.y * 100 - 0.2}%`, width: `${b.w * 100 + 1}%`, height: `${b.h * 100 + 0.4}%` }} />
            ))}
          </div>
        ))}
      </div>}
    </section>
  );
}
