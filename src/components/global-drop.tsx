"use client";
import { useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { UploadCloud } from "lucide-react";
import { deliver } from "@/lib/drop-inbox";

const editable = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes("Files");

/** Paste (Cmd/Ctrl+V) text or drop a PDF, photo, CSV or .eml anywhere: no modal, straight to checking. */
export function GlobalDrop() {
  const router = useRouter();
  const path = usePathname();
  const [over, setOver] = useState(false);

  useEffect(() => {
    const send = (files: File[], text: string) => { deliver({ files, text }); if (path !== "/invoices/new") router.push("/invoices/new"); };
    const onPaste = (e: ClipboardEvent) => {
      if (editable(e.target)) return;
      const files = Array.from(e.clipboardData?.files ?? []);
      const text = e.clipboardData?.getData("text/plain").trim() ?? "";
      if (files.length || text) { e.preventDefault(); send(files, files.length ? "" : text); }
    };
    let depth = 0;
    const onEnter = (e: DragEvent) => { if (hasFiles(e)) { depth++; setOver(true); } };
    const onLeave = (e: DragEvent) => { if (hasFiles(e) && --depth <= 0) { depth = 0; setOver(false); } };
    const onOver = (e: DragEvent) => { if (hasFiles(e)) e.preventDefault(); };
    const onDrop = (e: DragEvent) => {
      depth = 0; setOver(false);
      if (e.defaultPrevented || !hasFiles(e)) return; // the upload page's own dropzone already took it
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

  if (!over) return null;
  return (
    <div aria-hidden className="pointer-events-none fixed inset-0 z-[60] grid place-items-center bg-primary/10 backdrop-blur-[2px]">
      <div className="flex items-center gap-3 rounded-2xl border-2 border-dashed border-primary bg-card px-8 py-6 text-lg font-semibold text-primary"><UploadCloud className="size-7" />Drop to check this bill</div>
    </div>
  );
}
