"use client";
import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import { formatMoney } from "@/lib/audit/money";
import { sessionFile, keepForSession } from "@/lib/insights/session-files";
import { readDoc, type Doc } from "@/lib/insights/read-doc";
import { locateLines, storedBoxes } from "@/lib/insights/boxes";
import { onEvidenceFocus } from "@/lib/insights/evidence-focus";
import { actions } from "@/lib/data/store";
import type { SourceBox } from "@/lib/types";
import { MAX_FILE_BYTES } from "@/lib/extraction/types";
import { sniffFile, validateFile } from "@/lib/extraction/validate";
import type { AuditFinding, Invoice } from "@/lib/types";
import { relatedLines } from "@/lib/dispute-kit";
import { Disclosure } from "@/components/ui";

/** The original bill beside the parsed lines; hovering or focusing a line outlines it on the document. */
export function XrayViewer({ inv, findings }: { inv: Invoice; findings: AuditFinding[] }) {
  return (
    <Disclosure className="mb-4" title="X-ray view" subtitle="Your bill beside what we read">
      <Viewer inv={inv} findings={findings} />
    </Disclosure>
  );
}

function Viewer({ inv, findings }: { inv: Invoice; findings: AuditFinding[] }) {
  const [file, setFile] = useState(() => sessionFile(inv.id));
  const [doc, setDoc] = useState<{ file: File; doc?: Doc; error?: string } | null>(null);
  const [active, setActive] = useState<string | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!file) return;
    let alive = true;
    readDoc(file)
      .then((d) => { if (!alive) return; setDoc({ file, doc: d }); actions.setLineBoxes(inv.id, locateLines(d.rows, inv.lineItems)); })
      .catch(() => { if (alive) setDoc({ file, error: "Couldn't display that file." }); });
    return () => { alive = false; };
  }, [file]); // eslint-disable-line react-hooks/exhaustive-deps
  const [focused, setFocused] = useState<string[]>([]);
  useEffect(() => onEvidenceFocus((f) => setFocused(f?.invoiceId === inv.id ? f.lineIds : [])), [inv.id]);
  useEffect(() => { boxRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }); }, [active, focused, doc]); // `doc` too: a line chosen before the document finished reading is scrolled to once it is ready

  const current = doc && doc.file === file ? doc : null;
  const boxes: Record<string, SourceBox> = current?.doc ? { ...storedBoxes(inv), ...locateLines(current.doc.rows, inv.lineItems) } : {};
  const flagFor = (lineId: string) => findings.find((f) => relatedLines(inv, f).some((l) => l.id === lineId) || f.id.endsWith(lineId));

  async function attach(f: File | undefined) {
    if (!f) return;
    const error = f.size > MAX_FILE_BYTES || !/\.(pdf|png|jpe?g|webp)$/i.test(f.name) ? "Choose a PDF or image." : validateFile(f) ?? (await sniffFile(f));
    if (error) { alert(error); return; }
    keepForSession(inv.id, f); setFile(f);
  }

  return (
    <div>
      <label className="block text-sm"><span className="mb-1 block text-muted-foreground">{file ? file.name : "Attach the original PDF or photo."} It stays in memory for this tab only.</span>
        <input type="file" accept=".pdf,.png,.jpg,.jpeg,.webp" className="min-h-11 text-sm" onChange={(e) => attach(e.target.files?.[0])} /></label>
      {file && <div className="mt-3 grid gap-4 lg:grid-cols-2">
        <div className="max-h-[70vh] space-y-2 overflow-auto rounded-lg border bg-muted p-2">
          {!current && <p role="status" className="p-4 text-sm">Reading the document…</p>}
          {current?.error && <p role="alert" className="p-4 text-sm text-bad">{current.error}</p>}
          {current?.doc?.pages.map((src, n) => (
            <div key={n} className="relative">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={src} alt={`Page ${n + 1} of the original bill`} className="w-full bg-white" />
              {Object.entries(boxes).filter(([id, b]) => b.page === n + 1 && (flagFor(id) || active === id || focused.includes(id))).map(([id, b]) => (
                <div key={id} ref={active === id || focused[0] === id ? boxRef : undefined} aria-hidden className={cn("pointer-events-none absolute rounded-sm border-2 border-warn", (active === id || focused.includes(id)) && "bg-warn/20 ring-2 ring-warn")}
                  style={{ left: `${b.x * 100 - 0.5}%`, top: `${b.y * 100 - 0.2}%`, width: `${b.w * 100 + 1}%`, height: `${b.h * 100 + 0.4}%` }} />
              ))}
            </div>
          ))}
        </div>
        <ul className="divide-y self-start rounded-lg border">
          {inv.lineItems.map((l) => {
            const f = flagFor(l.id);
            return (
              <li key={l.id}>
                <button type="button" onMouseEnter={() => setActive(l.id)} onFocus={() => setActive(l.id)} onClick={() => setActive(l.id)} className={cn("block w-full px-3 py-2 text-left text-sm", f && "border-l-4 border-l-warn", active === l.id && "bg-muted")}>
                  <span className="flex justify-between gap-3"><span>{l.description}</span><span className="num">{formatMoney(l.total, inv.currency)}</span></span>
                  {active === l.id && f && <span className="mt-1 block text-xs text-warn">{f.title}. Expected {f.expected}; invoiced {f.actual}.</span>}
                  {active === l.id && current?.doc && !boxes[l.id] && <span className="mt-1 block text-xs text-muted-foreground">Not located on the document.</span>}
                </button>
              </li>
            );
          })}
        </ul>
      </div>}
    </div>
  );
}
