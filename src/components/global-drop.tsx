"use client";
import { useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { AnimatePresence, motion } from "framer-motion";
import { UploadCloud } from "lucide-react";
import { SPRING } from "@/components/ui";
import { deliver } from "@/lib/drop-inbox";
import { detectPaste, PASTE_LABEL } from "@/lib/polish";

const editable = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes("Files");

/** Paste (Cmd/Ctrl+V) text or drop a PDF, photo, CSV, .eml or ZIP anywhere: no modal, straight to checking. */
export function GlobalDrop() {
  const router = useRouter();
  const path = usePathname();
  const [over, setOver] = useState(false);
  const [offer, setOffer] = useState<{ files: File[]; text: string; label: string } | null>(null);

  useEffect(() => {
    const send = (files: File[], text: string) => { deliver({ files, text }); if (path !== "/invoices/new") router.push("/invoices/new"); };
    const onPaste = (e: ClipboardEvent) => {
      if (editable(e.target)) return;
      const files = Array.from(e.clipboardData?.files ?? []);
      const text = e.clipboardData?.getData("text/plain").trim() ?? "";
      const kind = files.length ? "file" : detectPaste(text);
      if (!kind) return; // ordinary text: leave it alone
      e.preventDefault();
      if (path === "/invoices/new") send(files, files.length ? "" : text); // already there to check something
      else setOffer({ files, text: files.length ? "" : text, label: kind === "file" ? "A file is on your clipboard" : PASTE_LABEL[kind] });
    };
    let depth = 0;
    const onEnter = (e: DragEvent) => { if (hasFiles(e)) { depth++; setOver(true); } };
    const onLeave = (e: DragEvent) => { if (hasFiles(e) && --depth <= 0) { depth = 0; setOver(false); } };
    const onOver = (e: DragEvent) => { if (hasFiles(e) || (!editable(e.target) && e.dataTransfer?.types.includes("text/plain"))) e.preventDefault(); };
    const onDrop = (e: DragEvent) => {
      depth = 0; setOver(false);
      if (e.defaultPrevented) return; // the upload page's own dropzone already took it
      if (!hasFiles(e)) {
        if (editable(e.target)) return;
        const text = e.dataTransfer?.getData("text/plain").trim() ?? "";
        const kind = detectPaste(text);
        if (kind) { e.preventDefault(); setOffer({ files: [], text, label: PASTE_LABEL[kind] }); }
        return;
      }
      e.preventDefault();
      const files = Array.from(e.dataTransfer?.files ?? []);
      if (files.length) send(files, "");
    };
    window.addEventListener("paste", onPaste);
    window.addEventListener("dragenter", onEnter); window.addEventListener("dragleave", onLeave);
    window.addEventListener("dragover", onOver); window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("paste", onPaste);
      window.removeEventListener("dragenter", onEnter); window.removeEventListener("dragleave", onLeave);
      window.removeEventListener("dragover", onOver); window.removeEventListener("drop", onDrop);
    };
  }, [path, router]);

  return (
    <>
    {offer && (
      <div role="region" aria-label="Pasted content" data-no-print onKeyDown={(e) => { if (e.key === "Escape") setOffer(null); }}
        className="fixed inset-x-3 top-16 z-[65] mx-auto flex max-w-md flex-wrap items-center gap-2 rounded-xl bg-card p-4 text-sm shadow-lg ring-1 ring-border">
        <p role="status" className="min-w-0 flex-1 basis-40"><strong className="font-semibold">{offer.label}.</strong> <span className="text-muted-foreground">It stays on this device.</span></p>
        <button type="button" onClick={() => { const o = offer; setOffer(null); deliver({ files: o.files, text: o.text }); router.push("/invoices/new"); }} className="min-h-11 cursor-pointer rounded-full bg-primary px-4 font-semibold text-primary-foreground">Check this now</button>
        <button type="button" onClick={() => setOffer(null)} className="min-h-11 cursor-pointer rounded-full px-3 font-medium text-muted-foreground hover:bg-muted">Not now</button>
      </div>
    )}
    <AnimatePresence>
      {over && (
        <motion.div aria-hidden initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }}
          className="pointer-events-none fixed inset-0 z-[60] grid place-items-center bg-background/80 p-6">
          <motion.div initial={{ scale: 0.96, y: 8 }} animate={{ scale: 1, y: 0 }} exit={{ scale: 0.98 }} transition={SPRING}
            className="relative flex w-full max-w-xl flex-col items-center gap-4 overflow-hidden rounded-xl border border-primary/40 bg-card px-8 py-14 text-center">
            <svg aria-hidden className="pointer-events-none absolute inset-[0.5px] size-[calc(100%-1px)] overflow-visible"><rect width="100%" height="100%" rx="11.5" fill="none" strokeWidth="1.5" strokeDasharray="7 6" className="animate-[dash-march_0.6s_linear_infinite] stroke-primary/70" /></svg>
            <span className="grid size-14 place-items-center rounded-xl bg-primary text-primary-foreground"><UploadCloud className="size-7" aria-hidden /></span>
            <p className="font-heading text-xl font-semibold tracking-tight text-balance sm:text-2xl">Drop your bills, scans, spreadsheets, emails or a ZIP anywhere to audit</p>
            <p className="text-sm text-muted-foreground">PDF, photo or scan, Excel or CSV, Word, bank file, email or ZIP, mixed together. It is read on this device.</p>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
    </>
  );
}
