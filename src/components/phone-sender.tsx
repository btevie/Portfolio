"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Camera } from "lucide-react";
import { gathered, newPeer, packDescription, unpackDescription } from "@/lib/phone-link/signal";
import { qrDataUrl } from "@/lib/phone-link/qr";
import { sendFile } from "@/lib/phone-link/transfer";
import { shrinkIfHuge } from "@/lib/extraction/shrink-image";

/** The page the phone opens from the laptop's QR code: shows an answer code, then sends photos straight to the laptop. */
export function PhoneSender() {
  const [state, setState] = useState<"working" | "answer" | "open" | "error">("working");
  const [qr, setQr] = useState("");
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(0);
  const [msg, setMsg] = useState("");
  const [copied, setCopied] = useState<"yes" | "no" | null>(null);
  const chan = useRef<RTCDataChannel | null>(null);
  const queue = useRef<Promise<void>>(Promise.resolve()); // one transfer at a time: overlapping sends would interleave frames on the channel

  useEffect(() => {
    const offer = location.hash.replace(/^#/, "");
    let dead = false;
    const peer = newPeer();
    peer.ondatachannel = (e) => { chan.current = e.channel; e.channel.onopen = () => setState("open"); e.channel.onclose = () => { if (dead) return; setState("error"); setMsg("The connection closed. Scan the code on your computer again."); }; };
    (async () => {
      try {
        if (!offer.startsWith("o=")) throw new Error("Open this page from the QR code shown on your computer.");
        await peer.setRemoteDescription(await unpackDescription(offer));
        await peer.setLocalDescription(await peer.createAnswer());
        await gathered(peer);
        const a = `${location.origin}/phone#a=${await packDescription(peer.localDescription!)}`;
        if (dead) return;
        setCode(a); setQr(qrDataUrl(a)); setState("answer");
      } catch (e) { if (dead) return; setState("error"); setMsg(e instanceof Error ? e.message : "Could not pair with the computer."); }
    })();
    return () => { dead = true; peer.close(); };
  }, []);

  function send(files: FileList | null) {
    if (!files || !chan.current) return;
    const list = Array.from(files);
    queue.current = queue.current.then(() => sendAll(list));
  }
  async function sendAll(list: File[]) {
    if (!chan.current) return;
    for (const f of list) {
      try { await sendFile(chan.current, await shrinkIfHuge(f, 6 * 1024 * 1024), f.name || "phone-photo.jpg"); setSent((n) => n + 1); }
      catch { setMsg("A photo could not be sent. Check you are still connected."); }
    }
  }

  async function copy() {
    try { await navigator.clipboard.writeText(code); setCopied("yes"); }
    catch { setCopied("no"); }
  }

  return (
    <main className="mx-auto max-w-md space-y-4 p-5 text-sm">
      <h1 className="text-xl font-semibold">Overbill phone camera</h1>
      {state === "working" && <p>Pairing with your computer…</p>}
      {state === "answer" && (
        <>
          <p>Show this code to your computer: scan it with the computer’s camera, or copy it and paste it there.</p>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={qr} alt="Pairing code for your computer" width={256} height={256} decoding="async" className="mx-auto size-64 rounded bg-white p-1" />
          <button type="button" className="min-h-11 cursor-pointer font-medium text-primary underline" onClick={() => void copy()}>{copied === "yes" ? "Copied" : "Copy code"}</button>
          <p role="status" className="text-xs text-muted-foreground">{copied === "yes" ? "Code copied. Paste it on your computer." : copied === "no" ? "Could not copy. Scan the code with your computer’s camera instead." : ""}</p>
          <p className="text-xs text-muted-foreground">Waiting for your computer to connect…</p>
          <Link href="/invoices/new" className="inline-flex min-h-11 items-center font-medium text-primary underline">Add a bill on this phone instead</Link>
        </>
      )}
      {state === "open" && (
        <>
          <p role="status" className="rounded-md bg-ok-bg px-3 py-2 font-medium text-ok">Connected. Photos go straight to your computer and are not uploaded anywhere.</p>
          <label className="inline-flex min-h-12 w-full cursor-pointer items-center justify-center gap-2 rounded-full bg-primary px-5 font-semibold text-primary-foreground">
            <Camera className="size-5" aria-hidden />Take photo
            <input type="file" accept="image/*" capture="environment" multiple className="sr-only" aria-label="Take a photo of a receipt or bill" onChange={(e) => { void send(e.target.files); e.target.value = ""; }} />
          </label>
          <p role="status">{sent} sent</p>
        </>
      )}
      {msg && <p role="alert" className="text-bad">{msg}</p>}
      {state === "error" && (
        <>
          <p className="text-muted-foreground">On your computer, open Check a bill and choose “Scan with phone”, then point this phone at the new code. You can also add photos on this phone.</p>
          <Link href="/invoices/new" className="inline-flex min-h-11 items-center rounded-full bg-primary px-5 font-semibold text-primary-foreground">Add a bill on this phone</Link>
        </>
      )}
    </main>
  );
}
