"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Camera } from "lucide-react";
import { gathered, newPeer, packDescription, unpackDescription, VersionMismatch } from "@/lib/phone-link/signal";
import { qrDataUrl } from "@/lib/phone-link/qr";
import { sendFile } from "@/lib/phone-link/transfer";
import { shrinkIfHuge } from "@/lib/extraction/shrink-image";
import { onResume } from "@/lib/app-lifecycle";
import { downloadBlob } from "@/lib/download";
import { kvDelete, kvGet, kvSet } from "@/lib/data/idb-mirror";
import { Button } from "@/components/ui";

/** The page the phone opens from the laptop's QR code: shows an answer code, then sends photos straight to the laptop. */
export function PhoneSender() {
  const [state, setState] = useState<"working" | "answer" | "open" | "closed" | "error">("working");
  const [qr, setQr] = useState("");
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(0);
  const [msg, setMsg] = useState("");
  const [copied, setCopied] = useState<"yes" | "no" | null>(null);
  const chan = useRef<RTCDataChannel | null>(null);
  const unsent = useRef<File[]>([]); // photos taken while the link was down (the phone slept, a call came in): kept, never dropped
  const [waiting, setWaiting] = useState(0);
  const saving = useRef<Promise<unknown>>(Promise.resolve());
  const queue = useRef<Promise<void>>(Promise.resolve()); // one transfer at a time: overlapping sends would interleave frames on the channel

  useEffect(() => {
    const offer = location.hash.replace(/^#/, "");
    let dead = false;
    const peer = newPeer();
    peer.ondatachannel = (e) => { chan.current = e.channel; e.channel.onopen = () => setState("open"); e.channel.onclose = () => { if (dead) return; setState("closed"); setMsg("The link to your computer closed, usually because the phone slept or another app took over. Photos you take now are kept here."); }; };
    (async () => {
      try {
        if (!offer.startsWith("o=")) throw new Error("Open this page from the QR code shown on your computer.");
        await peer.setRemoteDescription(await unpackDescription(offer));
        await peer.setLocalDescription(await peer.createAnswer());
        await gathered(peer);
        const a = `${location.origin}/phone#a=${await packDescription(peer.localDescription!)}`;
        if (dead) return;
        setCode(a); setQr(qrDataUrl(a)); setState("answer");
        try { sessionStorage.removeItem("overbill:phone-reloaded"); } catch { /* storage blocked: the answer still stands */ }
      } catch (e) {
        if (dead) return;
        // An out-of-date page fetches the new one by itself, once; the code stays in the address.
        if (e instanceof VersionMismatch && e.stale === "here") {
          // Without storage there is no way to remember the reload, so show the error instead of looping.
          try { if (!sessionStorage.getItem("overbill:phone-reloaded")) { sessionStorage.setItem("overbill:phone-reloaded", "1"); location.reload(); return; } } catch { /* storage blocked */ }
        }
        setState("error"); setMsg(e instanceof Error ? e.message : "Could not pair with the computer."); }
    })();
    return () => { dead = true; peer.close(); };
  }, []);

  // Scanning a new code in a tab that is already open only changes the part after "#": load the page again so it pairs with that code.
  useEffect(() => {
    // Waiting photos finish saving first: a reload in the middle of the write would drop them.
    const again = () => { if (location.hash.startsWith("#o=")) void saving.current.then(() => location.reload()); };
    window.addEventListener("hashchange", again);
    return () => window.removeEventListener("hashchange", again);
  }, []);

  function send(files: FileList | null) {
    if (!files || !chan.current) return;
    const list = Array.from(files);
    // Saved on the phone before they queue, so a page reload for a new code cannot lose one still waiting its turn.
    unsent.current.push(...list); setWaiting(unsent.current.length); persistUnsent();
    queue.current = queue.current.then(() => sendAll(list));
  }
  async function sendAll(list: File[]) {
    const keep = (f: File) => { if (!unsent.current.includes(f)) unsent.current.push(f); setWaiting(unsent.current.length); persistUnsent(); };
    // A kept photo stays saved on this phone until it has actually gone.
    const gone = (f: File) => { if (!unsent.current.includes(f)) return; unsent.current = unsent.current.filter((x) => x !== f); setWaiting(unsent.current.length); persistUnsent(); };
    for (const f of list) {
      if (!unsent.current.includes(f)) continue; // already sent by an earlier retry
      const ch = chan.current;
      if (!ch || ch.readyState !== "open") { keep(f); continue; }
      try { await sendFile(ch, await shrinkIfHuge(f, 6 * 1024 * 1024), f.name || "phone-photo.jpg"); gone(f); setSent((n) => n + 1); setMsg(""); }
      catch { keep(f); setMsg("A photo could not be sent yet. It is kept here, and goes when the link is back."); }
    }
  }
  /** Photos not yet sent are also kept in this phone's database, so if the link drops and the page has to be opened again from a new code, they are still here and go as soon as it connects. */
  function persistUnsent() {
    const list = unsent.current;
    if (!list.length) saving.current = kvDelete("phone-unsent").catch(() => {});
    else saving.current = kvSet("phone-unsent", list.map((f) => ({ name: f.name, type: f.type, blob: f }))).catch(() => {});
  }
  /** Tries the kept photos again. Runs when the phone wakes up, and from the button. */
  function resend() {
    // Read the list when its turn comes, so two retries in a row cannot send a photo twice.
    if (unsent.current.length) queue.current = queue.current.then(() => sendAll(unsent.current.slice()));
  }
  const resendRef = useRef<() => void>(() => {});
  useEffect(() => { // photos left from a link that dropped earlier
    void kvGet<{ name: string; type: string; blob: Blob }[]>("phone-unsent").then((found) => {
      if (!Array.isArray(found) || !found.length) return;
      const files = found.filter((f) => f && f.blob instanceof Blob).map((f) => new File([f.blob], typeof f.name === "string" ? f.name.slice(0, 200) : "phone-photo.jpg", { type: typeof f.type === "string" ? f.type : "image/jpeg" }));
      unsent.current = [...files, ...unsent.current]; setWaiting(unsent.current.length);
    });
  }, []);
  useEffect(() => { if (state === "open" && unsent.current.length) resendRef.current(); }, [state]); // the new link is up: send what was waiting
  useEffect(() => { resendRef.current = resend; });
  useEffect(() => onResume(() => { if (chan.current?.readyState === "open") resendRef.current(); }), []);
  function saveKept() { unsent.current.forEach((f, n) => downloadBlob(f, f.name || `phone-photo-${n + 1}.jpg`, f.type || "image/jpeg")); }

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
      {(state === "open" || state === "closed") && (
        <>
          {state === "open" && <p role="status" className="rounded-md bg-ok-bg px-3 py-2 font-medium text-ok">Connected. Photos go straight to your computer and are not uploaded anywhere.</p>}
          <label className="inline-flex min-h-12 w-full cursor-pointer items-center justify-center gap-2 rounded-full bg-primary px-5 font-semibold text-primary-foreground">
            <Camera className="size-5" aria-hidden />Take photo
            <input type="file" accept="image/*" capture="environment" multiple className="sr-only" aria-label="Take a photo of a receipt or bill" onChange={(e) => { void send(e.target.files); e.target.value = ""; }} />
          </label>
          <p role="status">{sent} sent{waiting > 0 ? `, ${waiting} waiting` : ""}</p>
          {waiting > 0 && <div className="flex flex-wrap gap-2">{state === "open" && <Button type="button" variant="primary" className="min-h-11" onClick={resend}>Send the {waiting} waiting</Button>}<Button type="button" className="min-h-11" onClick={saveKept}>Save them to this phone</Button></div>}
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
