"use client";
import { imageDimensions, imageSizeOk } from "@/lib/image-size";
import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import { formatMoney } from "@/lib/audit/money";
import { sessionFile, keepForSession } from "@/lib/insights/session-files";
import { matchLines, type Box, type Row } from "@/lib/insights/xray";
import { MAX_FILE_BYTES } from "@/lib/extraction/types";
import { sniffFile, validateFile } from "@/lib/extraction/validate";
import { groupIntoLines } from "@/lib/extraction/pdf-layout";
import type { AuditFinding, Invoice } from "@/lib/types";
import { relatedLines } from "@/lib/dispute-kit";
import { Button, Disclosure } from "@/components/ui";

export interface Doc { pages: string[]; rows: Row[] }

export async function readPdf(file: File): Promise<Doc> {
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), useSystemFonts: false });
  const doc = await task.promise;
  const out: Doc = { pages: [], rows: [] };
  try {
    for (let p = 1; p <= Math.min(doc.numPages, 5); p++) {
      const page = await doc.getPage(p);
      const view = page.getViewport({ scale: 1.5 });
      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil(view.width); canvas.height = Math.ceil(view.height);
      await page.render({ canvas, viewport: view }).promise;
      out.pages.push(canvas.toDataURL("image/png"));
      const base = page.getViewport({ scale: 1 });
      const items = (await page.getTextContent()).items.flatMap((i) => ("str" in i && i.str.trim() ? [{ str: i.str, x: i.transform[4], y: i.transform[5], w: i.width }] : []));
      const bands: (typeof items)[] = [];
      for (const it of items) { const b = bands.find((r) => Math.abs(r[0].y - it.y) < 2.5); if (b) b.push(it); else bands.push([it]); }
      for (const b of bands.sort((a, c) => c[0].y - a[0].y)) {
        const x = Math.min(...b.map((i) => i.x)), end = Math.max(...b.map((i) => i.x + i.w));
        out.rows.push({ text: groupIntoLines(b).join(" "), box: { page: p, x: x / base.width, y: (base.height - b[0].y - 11) / base.height, w: (end - x) / base.width, h: 15 / base.height } });
      }
    }
    return out;
  } finally { void task.destroy(); }
}

export async function readImage(file: File): Promise<Doc> {
  const url = await new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result as string); r.onerror = () => rej(r.error); r.readAsDataURL(file); });
  const img = new Image(); img.src = url; await img.decode();
  const { createWorker } = await import("tesseract.js");
  const worker = await createWorker("eng", 1, { workerPath: "/ocr/worker.min.js", corePath: "/ocr/core", langPath: "/ocr/lang", gzip: true, workerBlobURL: false });
  try {
    const { data } = await worker.recognize(file, {}, { blocks: true });
    const rows = (data.blocks ?? []).flatMap((b) => b.paragraphs.flatMap((p) => p.lines)).map((l) => ({
      text: l.text, box: { page: 1, x: l.bbox.x0 / img.width, y: l.bbox.y0 / img.height, w: (l.bbox.x1 - l.bbox.x0) / img.width, h: (l.bbox.y1 - l.bbox.y0) / img.height },
    }));
    return { pages: [url], rows };
  } finally { await worker.terminate(); }
}

/** The original bill beside the parsed lines; hovering or focusing a line outlines it on the document. */
export function XrayViewer({ inv, findings }: { inv: Invoice; findings: AuditFinding[] }) {
  return (
    <Disclosure className="mb-4" title="X-ray view">
      <Viewer inv={inv} findings={findings} />
    </Disclosure>
  );
}

function Viewer({ inv, findings }: { inv: Invoice; findings: AuditFinding[] }) {
  const [file, setFile] = useState(() => sessionFile(inv.id));
  const [doc, setDoc] = useState<{ file: File; doc?: Doc; error?: string } | null>(null);
  const [active, setActive] = useState<string | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!file) return;
    let alive = true;
    (/\.pdf$/i.test(file.name) ? readPdf(file) : readImage(file))
      .then((d) => { if (alive) setDoc({ file, doc: d }); })
      .catch(() => { if (alive) setDoc({ file, error: "Couldn't display that file." }); });
    return () => { alive = false; };
  }, [file]);
  useEffect(() => { boxRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }); }, [active]);

  const current = doc && doc.file === file ? doc : null;
  const boxes: Record<string, Box> = current?.doc ? matchLines(current.doc.rows, inv.lineItems) : {};
  const flagFor = (lineId: string) => findings.find((f) => relatedLines(inv, f).some((l) => l.id === lineId) || f.id.endsWith(lineId));

  async function attach(f: File | undefined) {
    if (!f) return;
    const error = !/\.(pdf|png|jpe?g|webp)$/i.test(f.name) ? "Choose a PDF, PNG, JPG or WebP file." : f.size > MAX_FILE_BYTES ? `This file is ${Math.ceil(f.size / 1048576)} MB. The limit is ${Math.floor(MAX_FILE_BYTES / 1048576)} MB.` : validateFile(f) ?? (await sniffFile(f));
    // A small file can still unpack to billions of pixels: read the size from its header before anything decodes it.
    if (!error && !/\.pdf$/i.test(f.name) && !imageSizeOk(imageDimensions(new Uint8Array(await f.arrayBuffer())))) { alert("That image is too large in pixels. Choose a smaller one."); return; }
    if (error) { alert(error); return; }
    keepForSession(inv.id, f); setFile(f);
  }

  return (
    <div>
      <p className="mb-2 text-sm text-muted-foreground">{file ? file.name : "Attach the original PDF or photo."} It stays in memory for this tab only.</p>
      <Button type="button" size="sm" onClick={() => picker.current?.click()}>{file ? "Choose another file" : "Choose file"}</Button>
      <input ref={picker} type="file" accept=".pdf,.png,.jpg,.jpeg,.webp" className="sr-only" tabIndex={-1} aria-label="Attach the original PDF or photo" onChange={(e) => { void attach(e.target.files?.[0]); e.target.value = ""; }} />
      {file && <div className="mt-3 grid gap-4 lg:grid-cols-2">
        <div className="max-h-[70vh] space-y-2 overflow-auto rounded-lg border bg-muted p-3">
          {!current && <p role="status" className="p-4 text-sm">Reading the document…</p>}
          {current?.error && <p role="alert" className="p-4 text-sm text-bad">{current.error}</p>}
          {current?.doc?.pages.map((src, n) => (
            <div key={n} className="relative">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img loading="lazy" decoding="async" src={src} alt={`Page ${n + 1} of the original bill`} className="w-full bg-white" />
              {Object.entries(boxes).filter(([id, b]) => b.page === n + 1 && (flagFor(id) || active === id)).map(([id, b]) => (
                <div key={id} ref={active === id ? boxRef : undefined} aria-hidden className={cn("pointer-events-none absolute rounded-sm border-2 border-warn", active === id && "bg-warn/20 ring-2 ring-warn")}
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
