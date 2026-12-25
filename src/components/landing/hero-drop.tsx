"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { cn } from "@/lib/cn";
import { deliver } from "@/lib/drop-inbox";
import { routeDrop } from "@/lib/drop-route";
import { INTAKE_ACCEPT } from "@/lib/ingest/convert";
import { track } from "@/lib/funnel";
import { useAppState } from "@/lib/data/store";
import { PasteButton } from "@/components/paste-button";

/** The hero's drop zone: the button asks a visitor to sign up first and picks a file for everyone else; drag a file onto it, or paste anywhere (the page-wide paste handler takes that). Hands the files to the upload flow and opens it. */
export function HeroDrop({ className, label = "Check a bill, free", sampleLabel = "See how it works", note }: { className?: string; label?: string; sampleLabel?: string; note?: string }) {
  const router = useRouter();
  const { email } = useAppState().user;
  const signedUp = email !== "" && email !== "demo@overbill.example";
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  // Fetch the upload screen while the visitor reads the page, so the first drop opens it at once.
  useEffect(() => { track("landed"); }, []);
  useEffect(() => { const t = setTimeout(() => router.prefetch("/invoices/new"), 800); return () => clearTimeout(t); }, [router]);
  const send = (list: FileList | null) => {
    const files = Array.from(list ?? []);
    if (!files.length) return;
    track("dropped");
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
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-8">
        <button type="button" onPointerEnter={() => router.prefetch("/invoices/new")} onClick={() => { if (signedUp) input.current?.click(); else router.push("/sign-up"); }} className="inline-flex h-16 cursor-pointer items-center justify-center rounded-full bg-primary hover:-translate-y-0.5 px-11 text-xl font-semibold text-primary-foreground transition-colors hover:bg-primary-hover active:scale-[0.98]">{label}</button>
        <Link href="/how-it-works" className="inline-flex min-h-11 items-center justify-center text-base font-semibold underline underline-offset-4">{sampleLabel}</Link>
      </div>
      <p className="mt-6 text-base leading-relaxed text-muted-foreground">
        {over ? "Drop it to check it." : (note ?? <>PDF, CSV, XLSX, EML or a photo.<span className="pointer-coarse:hidden"> Drag a file or paste with Ctrl/Cmd+V.</span></>)}
      </p>
      <PasteButton className="mt-3" onPasted={({ files, text }) => { track("dropped"); deliver({ files, text, medical: routeDrop(files, text) === "medical" }); router.push("/invoices/new"); }} />
    </div>
  );
}
