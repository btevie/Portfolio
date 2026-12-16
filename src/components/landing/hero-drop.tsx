"use client";
import { useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Upload } from "lucide-react";
import { cn } from "@/lib/cn";
import { deliver } from "@/lib/drop-inbox";
import { routeDrop } from "@/lib/drop-route";
import { INTAKE_ACCEPT } from "@/lib/ingest/convert";

/** The hero's drop zone: click to pick, drag a file onto it, or paste anywhere (the page-wide paste handler takes that). Hands the files to the upload flow and opens it. */
export function HeroDrop({ className }: { className?: string }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const send = (list: FileList | null) => {
    const files = Array.from(list ?? []);
    if (!files.length) return;
    deliver({ files, text: "", medical: routeDrop(files, "") === "medical" });
    router.push("/invoices/new");
  };
  return (
    <div
      onDragOver={(e) => { if (e.dataTransfer.types.includes("Files")) { e.preventDefault(); setOver(true); } }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { if (!e.dataTransfer.files.length) return; e.preventDefault(); setOver(false); send(e.dataTransfer.files); }}
      style={{ margin: -14 }}
      className={cn("rounded-3xl border-2 border-dashed p-3 transition-colors", over ? "border-primary bg-primary/10" : "border-transparent", className)}
    >
      <input ref={input} type="file" multiple accept={INTAKE_ACCEPT} aria-label="Choose bill files" className="sr-only" tabIndex={-1} onChange={(e) => { send(e.target.files); e.target.value = ""; }} />
      <div className="flex flex-col gap-3 sm:flex-row">
        <button type="button" onClick={() => input.current?.click()} className="inline-flex h-14 cursor-pointer items-center justify-center gap-2.5 rounded-full bg-primary px-8 text-base font-semibold text-primary-foreground transition-colors hover:bg-primary-hover active:scale-[0.98]">
          <Upload className="size-5" aria-hidden />Upload or drop a bill
        </button>
        <Link href="/demo?to=top" className="inline-flex h-14 items-center justify-center rounded-full border border-foreground/20 px-7 text-base font-semibold text-foreground transition-colors hover:bg-foreground/5 active:scale-[0.98]">Try sample messy bill</Link>
      </div>
      <p className="mt-3.5 text-sm text-muted-foreground">
        {over ? "Drop it to check it." : <>Drag a file here or paste with Ctrl/Cmd+V.<br />PDF, CSV, XLSX, EML/MSG, Photos, XML</>}
      </p>
    </div>
  );
}
