"use client";
import { useEffect, useRef, useState } from "react";
import { Copy, Download, ImageIcon } from "lucide-react";
import { Button, Modal } from "@/components/ui";
import { useAppState } from "@/lib/data/store";
import { downloadBlob } from "@/lib/download";
import { drawProofCard, proofCardModel } from "@/lib/proof-image";
import type { AuditFinding, Invoice } from "@/lib/types";

const png = (canvas: HTMLCanvasElement) => new Promise<Blob>((ok, fail) => canvas.toBlob((b) => (b ? ok(b) : fail(new Error("The image could not be made."))), "image/png"));

/** A picture of one discrepancy to paste into an email or ticket. It is drawn here, shown before it goes anywhere, and never uploaded. */
export function ProofExport({ f, inv }: { f: AuditFinding; inv: Invoice }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button type="button" variant="secondary" size="sm" className="min-h-11 w-fit" onClick={() => setOpen(true)}><ImageIcon className="size-4" aria-hidden />Proof card</Button>
      <Modal open={open} onClose={() => setOpen(false)} title="Proof card" wide>
        {open && <Body f={f} inv={inv} />}
      </Modal>
    </>
  );
}

function Body({ f, inv }: { f: AuditFinding; inv: Invoice }) {
  const state = useAppState();
  const [showNumber, setShowNumber] = useState(false);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [canvas, setCanvas] = useState<HTMLCanvasElement | null>(null);
  const model = proofCardModel(state, inv, f, { showNumber });
  const drawn = useRef("");
  useEffect(() => {
    const key = JSON.stringify(model);
    if (!canvas || drawn.current === key) return;
    drawProofCard(canvas, model); drawn.current = key;
  });
  const copy = async () => {
    if (!canvas) return;
    try {
      // The promise form keeps the click's permission in Safari, which drops it across an await.
      await navigator.clipboard.write([new ClipboardItem({ "image/png": png(canvas) })]);
      setStatus({ ok: true, text: "Copied. Paste it into your email or ticket." });
    } catch { setStatus({ ok: false, text: "This browser wouldn’t copy the image. Download it instead." }); }
  };
  const save = async () => {
    if (!canvas) return;
    try { downloadBlob(await png(canvas), "overbill-proof.png", "image/png"); setStatus({ ok: true, text: "Saved as overbill-proof.png." }); }
    catch (e) { setStatus({ ok: false, text: (e as Error).message }); }
  };
  return (
    <div className="space-y-3">
      <canvas ref={setCanvas} data-testid="proof-canvas" role="img" aria-label={`${model.vendor}. ${model.title}. Expected ${model.expected}, billed ${model.billed}, difference ${model.difference}. ${model.reference}.`} className="h-auto w-full rounded-xl border border-border bg-white" />
      {!model.medical && <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm"><input type="checkbox" className="size-5 accent-[var(--primary)]" checked={showNumber} onChange={(e) => { setShowNumber(e.target.checked); setStatus(null); }} />Show the invoice number</label>}
      <p className="text-xs text-muted-foreground">{model.medical ? "This looks like a medical bill, so the provider, invoice number and description are left out. " : "Your name, email and account numbers are masked where Overbill recognises them. "}Look it over before you send it. It is made on this device and not uploaded.</p>
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" className="min-h-11" onClick={() => void copy()}><Copy className="size-4" aria-hidden />Copy image</Button>
        <Button className="min-h-11" onClick={() => void save()}><Download className="size-4" aria-hidden />Download PNG</Button>
      </div>
      <p role="status" className={status?.ok === false ? "min-h-5 text-sm text-bad" : "min-h-5 text-sm text-ok"}>{status?.text}</p>
    </div>
  );
}
