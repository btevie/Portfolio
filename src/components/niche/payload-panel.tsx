"use client";
import { useRef, useState } from "react";
import { actions } from "@/lib/data/store";
import { MAX_PAYLOAD_CHARS, type PayloadKind } from "@/lib/niche/types";
import type { Invoice } from "@/lib/types";
import { Button, Disclosure, fieldClass } from "@/components/ui";

const LABEL: Record<PayloadKind, string> = { "swiss-qr": "Swiss QR-bill (text of the code)", iso20022: "ISO 20022 payment (pain / camt XML)", einvoice: "E-invoice XML (XRechnung, ZUGFeRD, Factur-X, UBL)" };

/** Keep the machine-readable payment or invoice file with a bill, and see whether it agrees with what the bill shows. Stays in this browser. */
export function PayloadPanel({ inv }: { inv: Invoice }) {
  const [kind, setKind] = useState<PayloadKind>("swiss-qr");
  const [text, setText] = useState("");
  const [name, setName] = useState("");
  const [msg, setMsg] = useState("");
  const pick = useRef(0);
  async function file(f: File | undefined) { if (!f) return; const mine = ++pick.current; if (f.size > MAX_PAYLOAD_CHARS) return setMsg("That file is too large to keep."); const read = await f.text(); if (mine !== pick.current) return; setText(read); setName(f.name); if (/\.xml$/i.test(f.name) && kind === "swiss-qr") setKind("einvoice"); }
  function attach() { const err = actions.attachPayload(inv.id, kind, text, name || undefined); setMsg(err ?? "Attached. Findings update below."); if (!err) { setText(""); setName(""); } }
  const list = inv.payloads ?? [];
  return (
    <Disclosure className="mb-4" title="Compare with a QR-bill, bank file or e-invoice" subtitle={list.length ? `${list.length} attached` : "Catch a payment code that differs from the bill"}>
      <div className="grid gap-3">
        <label className="text-xs">What is it<select className={`${fieldClass} mt-1 h-10`} value={kind} onChange={(e) => { pick.current++; setKind(e.target.value as PayloadKind); }}>{(Object.keys(LABEL) as PayloadKind[]).map((k) => <option key={k} value={k}>{LABEL[k]}</option>)}</select></label>
        <label className="text-xs">Paste the text, or choose a file<textarea className={`${fieldClass} mt-1 min-h-24 font-mono text-xs`} value={text} maxLength={MAX_PAYLOAD_CHARS} onChange={(e) => { pick.current++; setText(e.target.value); }} placeholder={kind === "swiss-qr" ? "SPC\n0200\n1\nCH93…" : "<?xml …"} /></label>
        <input type="file" accept=".xml,.txt" aria-label="Choose a file" onChange={(e) => void file(e.target.files?.[0])} className="text-xs" />
        <div className="flex items-center gap-3"><Button type="button" variant="primary" size="sm" onClick={attach}>Attach</Button>{msg && <p role="status" className="text-sm text-muted-foreground">{msg}</p>}</div>
        {list.length > 0 && <ul className="text-sm">{list.map((p, i) => <li key={i} className="flex items-center justify-between gap-2 border-t border-border py-1.5"><span>{LABEL[p.kind].split(" (")[0]}{p.name ? ` · ${p.name}` : ""}</span><Button type="button" variant="secondary" size="sm" onClick={() => actions.removePayload(inv.id, i)}>Remove</Button></li>)}</ul>}
        <p className="text-xs text-muted-foreground">Compared as exact amounts, accounts and references. Nothing is sent anywhere.</p>
      </div>
    </Disclosure>
  );
}
