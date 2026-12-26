"use client";
import { useState } from "react";
import { ClipboardPaste } from "lucide-react";
import { cn } from "@/lib/cn";
import { newId } from "@/lib/ids";

const EXT: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "application/pdf": "pdf" };

/** For phones, where there is no Ctrl+V: reads the clipboard when tapped, and only then. A copied picture or file wins over copied text. */
export function PasteButton({ onPasted, className }: { onPasted: (d: { files: File[]; text: string }) => void; className?: string }) {
  const [problem, setProblem] = useState("");
  async function paste() {
    setProblem("");
    try {
      if (navigator.clipboard.read) {
        const files: File[] = [];
        let text = "";
        for (const item of await navigator.clipboard.read()) {
          const type = item.types.find((t) => EXT[t]);
          if (type) files.push(new File([await item.getType(type)], `pasted-${newId().slice(-6)}.${EXT[type]}`, { type }));
          else if (item.types.includes("text/plain")) text += await (await item.getType("text/plain")).text();
        }
        if (files.length || text.trim()) return onPasted({ files, text: files.length ? "" : text });
      } else {
        const text = await navigator.clipboard.readText();
        if (text.trim()) return onPasted({ files: [], text });
      }
      setProblem("There is nothing to paste yet. Copy the bill first.");
    } catch {
      setProblem("The browser did not let Overbill read the clipboard. Choose Paste text and press and hold in the box instead.");
    }
  }
  return (
    <div className={cn("pointer-fine:hidden", className)}>
      <button type="button" onClick={() => void paste()} className="inline-flex min-h-12 w-full cursor-pointer items-center justify-center gap-2 rounded-full border bg-card px-5 text-sm font-semibold active:scale-[0.98]"><ClipboardPaste className="size-5" aria-hidden />Paste a copied bill</button>
      <p role="status" className="mt-1 text-sm text-muted-foreground empty:hidden">{problem}</p>
    </div>
  );
}
