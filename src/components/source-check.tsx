"use client";
import { useEffect, useState } from "react";
import { markSource } from "@/lib/extraction/source-marks";
import type { ExtractedInvoice } from "@/lib/extraction/types";
import { cn } from "@/lib/cn";

const SHOWN = 20_000;

/** For text and CSV bills: the original text with the values Overbill read highlighted in place. */
export function SourceCheck({ blob, pages, name, extracted }: { blob?: Blob; pages?: Blob[]; name: string; extracted: ExtractedInvoice }) {
  const photo = !!blob && (blob.type.startsWith("image/") || /\.(png|jpe?g|webp)$/i.test(name));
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
  if (blob && extracted.method === "ocr" && /\.pdf$/i.test(name)) return <ScanCheck key={name} pdf={blob} name={name} />;
  if (photo) return <PhotoCheck key={name} photos={[blob!, ...(pages ?? [])]} name={name} />;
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

/** The photo beside the figures being confirmed, open from the start. Tap it to see it at full size and scroll around. */
function PhotoCheck({ photos, name }: { photos: Blob[]; name: string }) {
  const [urls, setUrls] = useState<string[]>([]);
  const [zoom, setZoom] = useState(false);
  useEffect(() => {
    const made = photos.map((p) => URL.createObjectURL(p));
    queueMicrotask(() => setUrls(made));
    return () => { made.forEach((u) => URL.revokeObjectURL(u)); setUrls([]); };
    // The list is rebuilt on every render; the photos in it only change when their number does (the parent is keyed by the bill).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [photos.length]);
  if (!urls.length) return null;
  return (
    <figure className="mt-3 rounded-lg border bg-card p-2" data-testid="photo-check">
      <div className="max-h-72 overflow-auto">
        {urls.map((u, i) => (
          <button key={u} type="button" onClick={() => setZoom((z) => !z)} aria-pressed={zoom} className="block cursor-zoom-in">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={u} alt={urls.length > 1 ? `${name}, page ${i + 1}` : name} className={zoom ? "w-[200%] max-w-none" : "mx-auto h-auto max-w-full"} />
          </button>
        ))}
      </div>
      <figcaption className="mt-1 text-xs text-muted-foreground">Compare the figures below with your photo. Tap it to {zoom ? "fit it again" : "zoom in"}.</figcaption>
    </figure>
  );
}

/** A scanned PDF is drawn page by page, so it can be compared like a photo. If it cannot be drawn, the View button on the row still works. */
function ScanCheck({ pdf, name }: { pdf: Blob; name: string }) {
  const [pages, setPages] = useState<Blob[]>([]);
  useEffect(() => {
    let live = true;
    void (async () => {
      const { pdfToImages } = await import("@/lib/extraction/pdf");
      const made = await pdfToImages(await pdf.arrayBuffer(), 5);
      if (live) setPages(made);
    })().catch(() => {});
    return () => { live = false; };
  }, [pdf]);
  return pages.length ? <PhotoCheck photos={pages} name={name} /> : null;
}
