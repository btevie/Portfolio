"use client";
import { cleanOtp } from "@/lib/otp-code";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, ClipboardCopy, Inbox, Mail } from "lucide-react";
import { Button, fieldClass } from "@/components/ui";
import { inboxPost, pullBills, type InboxReply } from "@/lib/inbox-client";
import { authPost, useServerSession } from "@/lib/server-auth";
import { copySensitive } from "@/lib/clipboard";

const ago = (t: number) => { const d = Math.max(0, Math.round((Date.now() - t) / 60_000)); return d < 2 ? "just now" : d < 120 ? `${d} min ago` : d < 2880 ? `${Math.round(d / 60)} h ago` : `${Math.round(d / 1440)} days ago`; };
const GMAIL_NOTES: Record<string, string> = { connected: "Gmail connected. Press “Scan Gmail now” to look for bills.", declined: "Gmail was not connected: you chose not to allow it.", scope: "Gmail was not connected: read-only access to mail was not allowed.", failed: "Gmail could not be connected. Try again.", busy: "Too many attempts. Try again in a few minutes." };

/** Bills by email: a private forwarding address, an optional read-only Gmail scan, and a button that moves what arrived onto this device to be checked. */
/** True when there is an email intake to point at: signed in, and this server has an inbox or Gmail set up (or could not say). */
export function useEmailIntake(): boolean {
  const session = useServerSession();
  const signedIn = session?.enabled === true && session.stage === "full";
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (!signedIn) return;
    let live = true;
    void inboxPost("inbox", "status").then((r) => { if (live) setOn(!r.ok || Boolean(r.enabled || r.gmail?.configured)); });
    return () => { live = false; };
  }, [signedIn]);
  return signedIn && on;
}

export function BillsByEmail() {
  const session = useServerSession();
  const router = useRouter();
  const [box, setBox] = useState<{ who: string; r: InboxReply } | null>(null);
  const [msg, setMsg] = useState(() => (typeof window === "undefined" ? "" : GMAIL_NOTES[new URLSearchParams(window.location.search).get("gmail") ?? ""] ?? ""));
  const [busy, setBusy] = useState("");
  const [copied, setCopied] = useState(false);
  const [stepUp, setStepUp] = useState<null | "rotate" | "connect">(null);
  const [proof, setProof] = useState(""); const [proofCode, setProofCode] = useState("");
  const [err, setErr] = useState<{ who: string; text: string } | null>(null);
  const inFlight = useRef(false);
  const signedIn = session?.enabled === true && session.stage === "full";
  const who = signedIn ? (session?.user?.email ?? "") : "";
  // What was loaded belongs to one account; a different account (or a sign-out) never sees the last one's address or waiting bills.
  const s = box && box.who === who ? box.r : null;
  const loadError = err && err.who === who ? err.text : "";
  const setS = (r: InboxReply) => setBox({ who, r });
  const load = useCallback(() => inboxPost("inbox", "status").then((r) => { if (r.ok) { setBox({ who, r }); setErr(null); } else setErr({ who, text: r.error ?? "Could not load your inbox." }); }), [who]);
  useEffect(() => {
    if (!signedIn) return;
    void load();
    if (new URLSearchParams(window.location.search).has("gmail")) window.history.replaceState(null, "", window.location.pathname);
  }, [signedIn, who, load]);
  if (signedIn && !s && loadError) return <section className="space-y-2 px-4 py-4 text-sm" data-testid="bills-by-email"><p role="alert" className="text-muted-foreground">Bills by email: {loadError}</p><Button size="sm" variant="secondary" className="min-h-10" onClick={() => void load()}>Try again</Button></section>;
  if (!signedIn || !s || (!s.enabled && !s.gmail?.configured)) return null;

  const ready = (s.items ?? []).filter((i) => i.status === "ready");
  const skipped = (s.items ?? []).filter((i) => i.status === "skipped");
  const gm = s.gmail;
  const run = async (name: string, f: () => Promise<void>) => { if (inFlight.current) return; inFlight.current = true; setBusy(name); setMsg(""); try { await f(); } finally { inFlight.current = false; setBusy(""); } };
  const needProof = (r: InboxReply, again: "rotate" | "connect") => { if (r.code === "STEP_UP_REQUIRED") { setStepUp(again); setMsg("Confirm your password first."); return true; } return false; };

  const copy = () => { if (s.address) void copySensitive(s.address).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1800); }); };
  const rotate = () => run("rotate", async () => { const r = await inboxPost("inbox", "rotate"); if (r.ok) { setS(r); setMsg("New address made. The old one no longer works."); } else if (!needProof(r, "rotate")) setMsg(r.error ?? "Could not make a new address."); });
  const connect = () => run("connect", async () => { const r = await inboxPost("gmail", "start"); if (r.ok && r.url) window.location.assign(r.url); else if (!needProof(r, "connect")) setMsg(r.error ?? "Could not start."); });
  const scan = () => run("scan", async () => {
    const r = await inboxPost("gmail", "scan");
    if (!r.ok) { setMsg(r.error ?? "Could not scan."); return; }
    await load();
    setMsg(r.added ? `Found ${r.added} new bill${r.added === 1 ? "" : "s"}.` : "No new bills found.");
    if (r.skippedMedical) setMsg((m) => `${m} ${r.skippedMedical} looked medical and was left alone.`);
    if (r.full) setMsg((m) => `${m} The waiting list is full: check these first, then scan again.`);
  });
  const disconnect = () => run("disconnect", async () => { const r = await inboxPost("gmail", "disconnect"); if (r.ok) { await load(); setMsg("Gmail disconnected. Google can no longer be asked for your mail."); } else setMsg(r.error ?? "Could not disconnect."); });
  const check = () => run("pull", async () => {
    const { files, failed } = await pullBills(s.items ?? []);
    await load();
    if (files.length) router.push("/invoices/new"); else setMsg(failed ? "Could not fetch those bills. Try again." : "Nothing to check.");
  });
  async function prove() {
    const r = await authPost("reauth", { password: proof, ...(proofCode ? { code: cleanOtp(proofCode) } : {}) });
    if (!r.ok) { setMsg(r.error ?? "Could not confirm."); return; }
    const again = stepUp; setStepUp(null); setProof(""); setProofCode("");
    if (again === "rotate") await rotate(); else if (again === "connect") await connect();
  }

  return (
    <section className="space-y-4 px-4 py-4 text-sm" aria-labelledby="bills-email-h" data-testid="bills-by-email">
      <div>
        <h3 id="bills-email-h" className="flex items-center gap-2 font-heading text-base font-semibold"><Mail className="size-4 text-primary" aria-hidden />Bills by email</h3>
        <p className="mt-1 text-muted-foreground">Bills that reach you by email get checked for errors without you downloading anything. They wait here, sealed, for up to {s.keepDays ?? 14} days. When you press <em>Check them</em>, they move onto this device and the copy here is deleted. Medical bills are never kept on the server.</p>
      </div>

      {s.enabled && s.address && (
        <div className="space-y-2">
          <p className="font-medium">Your private address</p>
          <div className="flex flex-wrap items-center gap-2">
            <code className="num break-all rounded-lg bg-muted px-2.5 py-1.5 text-xs" data-testid="inbox-address">{s.address}</code>
            <Button size="sm" variant="secondary" className="min-h-10" onClick={copy}>{copied ? <Check className="size-4" aria-hidden /> : <ClipboardCopy className="size-4" aria-hidden />}{copied ? "Copied" : "Copy"}</Button>
            <Button size="sm" variant="secondary" className="min-h-10" disabled={!!busy} onClick={() => void rotate()}>Make a new address</Button>
          </div>
          <details className="rounded-lg border border-border/50 bg-card/70">
            <summary className="min-h-10 cursor-pointer px-3 py-2.5 font-medium">Send every bill here automatically (Gmail)</summary>
            <ol className="list-decimal space-y-1 px-3 pb-3 pl-8 text-muted-foreground">
              <li>In Gmail: Settings → Forwarding and POP/IMAP → Add a forwarding address, and paste the address above.</li>
              <li>Gmail sends a confirmation code to it. The code shows on this page within a minute (reload to see it). Type it into Gmail.</li>
              <li>Settings → Filters and blocked addresses → Create a new filter. Use <em>Has the words</em>: <code className="num">invoice OR factuur OR rekening OR receipt</code> and <em>Has attachment</em>, then choose <em>Forward it to</em> this address.</li>
            </ol>
          </details>
        </div>
      )}

      {gm?.configured && (
        <div className="space-y-2">
          <p className="font-medium">Gmail scan</p>
          {gm.connected ? (
            <>
              <p className="text-muted-foreground">Connected{gm.email ? ` as ${gm.email}` : ""}, read-only. {gm.lastScan ? `Last scanned ${ago(gm.lastScan)}.` : "Not scanned yet."} Only messages with a bill-like attachment and bill-like words are opened; sent mail and drafts never are.</p>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" className="min-h-11" disabled={!!busy} onClick={() => void scan()}>{busy === "scan" ? "Scanning…" : "Scan Gmail now"}</Button>
                <Button size="sm" variant="secondary" className="min-h-11" disabled={!!busy} onClick={() => void disconnect()}>Disconnect and revoke</Button>
              </div>
            </>
          ) : (
            <>
              <p className="text-muted-foreground">Let Overbill look through Gmail for bills, once, whenever you press Scan. It asks Google for read-only access, only finds bill-like attachments, and you can revoke it at any time. Nothing is read until you press Scan.</p>
              <Button size="sm" className="min-h-11" disabled={!!busy} onClick={() => void connect()}>Connect Gmail</Button>
            </>
          )}
        </div>
      )}

      {stepUp && (
        <div role="group" aria-label="Confirm your password" className="flex flex-wrap items-center gap-2 rounded-xl bg-muted/60 p-2.5">
          <input type="password" autoComplete="current-password" aria-label="Your password" className={`${fieldClass} h-10 w-56`} value={proof} onChange={(e) => setProof(e.target.value)} placeholder="Your password" />
          <input inputMode="numeric" autoComplete="one-time-code" aria-label="Authenticator code, if you use one" className={`${fieldClass} h-10 w-40`} value={proofCode} onChange={(e) => setProofCode(e.target.value)} placeholder="2FA code (if used)" />
          <Button size="sm" className="min-h-10" onClick={() => void prove()}>Confirm</Button>
          <Button size="sm" variant="secondary" className="min-h-10" onClick={() => setStepUp(null)}>Cancel</Button>
        </div>
      )}

      <div className="space-y-2" data-testid="inbox-waiting">
        <p className="flex items-center gap-2 font-medium"><Inbox className="size-4 text-primary" aria-hidden />{ready.length ? `${ready.length} bill${ready.length === 1 ? "" : "s"} waiting` : "No bills waiting"}</p>
        {ready.length > 0 && (
          <>
            <ul className="divide-y divide-border/50 rounded-lg border border-border/50 bg-card/70">
              {ready.map((i) => <li key={i.id} className="flex flex-wrap items-baseline justify-between gap-x-3 px-3 py-2"><span className="min-w-0 truncate font-medium">{i.subject || i.filename}</span><span className="text-xs text-muted-foreground">{i.sender.replace(/<.*>/, "").trim() || i.filename} · {ago(i.receivedAt)}</span></li>)}
            </ul>
            <Button className="min-h-11" disabled={!!busy} onClick={() => void check()}>{busy === "pull" ? "Moving them here…" : `Check them for errors`}</Button>
          </>
        )}
        {skipped.map((i) => <p key={i.id} className="text-xs text-muted-foreground">{i.filename ? `Skipped “${i.subject || i.filename}”: ` : ""}{i.note}</p>)}
      </div>
      {msg && <p role="status" className="text-xs text-muted-foreground">{msg}</p>}
    </section>
  );
}
