"use client";

import { keepAwake } from "@/lib/wake-lock";
import { useEffect, useRef, useState } from "react";
import { Smartphone } from "lucide-react";
import { Button, Modal } from "@/components/ui";
import { Textarea } from "@/components/ui/textarea";
import { gathered, newPeer, packDescription, unpackDescription } from "@/lib/phone-link/signal";
import { qrDataUrl } from "@/lib/phone-link/qr";
import { receiver } from "@/lib/phone-link/transfer";

type Step = "starting" | "offer" | "connected" | "error";
type Detector = { detect(v: HTMLVideoElement): Promise<{ rawValue: string }[]> };
type DetectorCtor = new (o: { formats: string[] }) => Detector;

/**
 * "Scan with phone": the laptop shows a QR code, the phone opens it and shows a code back, and photos then travel straight
 * from phone to browser over the local network (WebRTC data channel). No Overbill server or cloud relays them.
 */
export function PhoneLink({ onFile }: { onFile: (f: File) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button type="button" onClick={() => setOpen(true)}><Smartphone className="size-4" aria-hidden />Scan with phone</Button>
      <Modal open={open} onClose={() => setOpen(false)} title="Scan with your phone" wide>{open && <Pairing onFile={onFile} />}</Modal>
    </>
  );
}

function Pairing({ onFile }: { onFile: (f: File) => void }) {
  const [step, setStep] = useState<Step>("starting");
  const [qr, setQr] = useState("");
  const [link, setLink] = useState("");
  const [answer, setAnswer] = useState("");
  const [msg, setMsg] = useState("");
  const [received, setReceived] = useState(0);
  const [scanning, setScanning] = useState(false);
  const pc = useRef<RTCPeerConnection | null>(null);
  const video = useRef<HTMLVideoElement>(null);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const onFileRef = useRef(onFile);
  useEffect(() => { onFileRef.current = onFile; });

  useEffect(() => {
    let dead = false;
    const peer = newPeer();
    pc.current = peer;
    const ch = peer.createDataChannel("overbill");
    ch.binaryType = "arraybuffer";
    ch.onopen = () => { setMsg(""); setStep("connected"); };
    ch.onmessage = (e) => handle(e.data);
    const handle = receiver((f) => { setReceived((n) => n + 1); onFileRef.current(f); }, (m) => setMsg(m), (answer) => { if (ch.readyState === "open") ch.send(answer); });
    (async () => {
      try {
        await peer.setLocalDescription(await peer.createOffer());
        await gathered(peer);
        const code = await packDescription(peer.localDescription!);
        const url = `${location.origin}/phone#o=${code}`;
        if (dead) return;
        setLink(url); setQr(qrDataUrl(url)); setStep("offer");
      } catch { if (!dead) { setStep("error"); setMsg("This browser could not start a direct connection."); } }
    })();
    return () => { dead = true; ch.close(); peer.close(); };
  }, []);

  async function accept(code: string) {
    try {
      const peer = pc.current!;
      await peer.setRemoteDescription(await unpackDescription(code));
      setMsg("");
      setTimeout(() => { if (alive.current && peer.connectionState !== "connected" && peer.signalingState !== "closed") setMsg("Still not connected. Check that both devices are on the same Wi-Fi, turn off any VPN on either one, then close this window and try again."); }, 12_000);
    } catch (e) { setMsg(e instanceof Error ? e.message : "That code could not be read."); }
  }

  // Optional: read the phone's answer code with this computer's webcam (Chrome/Edge/Android). Pasting always works.
  async function scan() {
    const Ctor = (globalThis as unknown as { BarcodeDetector?: DetectorCtor }).BarcodeDetector;
    if (!Ctor) return setMsg("This browser cannot read QR codes with the webcam. Paste the code from your phone instead.");
    let stream: MediaStream | null = null;
    const awake = keepAwake(); // the screen may not lock or dim while the camera is looking for the code
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: true });
      setScanning(true); setMsg("");
      await new Promise((r) => setTimeout(r, 50));
      const v = video.current!; v.srcObject = stream; await v.play();
      const track = stream.getVideoTracks()[0];
      const det = new Ctor({ formats: ["qr_code"] });
      // A call, an alarm or another app can take the camera, and the system pauses the picture when the page is put away. Time spent away does not
      // count against the minute of looking, a paused picture is started again, and a camera that is really gone ends the scan with a clear message.
      let looked = 0, away = 0;
      while (looked < 300 && away < 1500 && alive.current) {
        if (!track || track.readyState === "ended") { setMsg("The camera was taken by something else (a call, an alarm or another app). Tap Scan again, or paste the code."); break; }
        if (document.hidden || track.muted) { away++; await new Promise((r) => setTimeout(r, 200)); continue; }
        if (v.paused) await v.play().catch(() => {});
        looked++;
        try { const hit = (await det.detect(v))[0]; if (hit) { await accept(hit.rawValue); break; } } catch { /* a frame that cannot be read yet: try the next one */ }
        await new Promise((r) => setTimeout(r, 200));
      }
    } catch { setMsg("The camera could not be used. Paste the code from your phone instead."); }
    awake();
    stream?.getTracks().forEach((t) => t.stop());
    if (alive.current) setScanning(false);
  }

  if (step === "error") return <p role="alert" className="text-sm text-bad">{msg}</p>;
  return (
    <div className="space-y-4 text-sm">
      <p className="rounded-md bg-primary-soft px-3 py-2 text-primary">Photos go straight from your phone to this browser over your Wi-Fi. They are not uploaded anywhere. Both devices must be on the same network.</p>
      {step === "starting" && <p>Preparing a private link…</p>}
      {step === "offer" && (
        <>
          <ol className="list-decimal space-y-3 pl-5">
            <li>Point your phone camera at this code and open the link.{" "}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={qr} alt="QR code that opens the phone page" width={224} height={224} decoding="async" className="mx-auto my-2 size-56 rounded bg-white p-1" />
              <span className="block text-xs text-muted-foreground">The phone must be able to open this app’s address ({typeof location !== "undefined" ? location.origin : ""}). On a laptop running Overbill locally, use the laptop’s network address, not localhost.</span>
              <button type="button" className="mt-1 min-h-9 cursor-pointer text-xs font-medium text-primary hover:underline" onClick={() => void navigator.clipboard?.writeText(link)}>Copy link instead</button>
            </li>
            <li>The phone shows a second code. Scan it here, or paste it below.
              <div className="mt-2 flex flex-wrap gap-2"><Button type="button" size="sm" onClick={() => void scan()} disabled={scanning}>Scan with this computer’s camera</Button></div>
              {scanning && <video ref={video} muted playsInline className="mt-2 w-full max-w-xs rounded" aria-label="Camera view for reading the phone's code" />}
              <label htmlFor="phone-answer" className="sr-only">Code from your phone</label>
              <Textarea id="phone-answer" rows={3} value={answer} onChange={(e) => setAnswer(e.target.value)} placeholder="Paste the code shown on your phone" className="mt-2 text-xs" />
              <div className="mt-2"><Button type="button" size="sm" variant="primary" disabled={!answer.trim()} onClick={() => void accept(answer)}>Connect</Button></div>
            </li>
          </ol>
        </>
      )}
      {step === "connected" && <p role="status" className="rounded-md bg-ok-bg px-3 py-2 font-medium text-ok">Connected. Take photos on your phone: {received === 0 ? "they will appear in the upload list." : `${received} received so far.`}</p>}
      {msg && <p role="alert" className="text-bad">{msg}</p>}
    </div>
  );
}
