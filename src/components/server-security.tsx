"use client";
import { cleanOtp } from "@/lib/otp-code";
import { useEffect, useState } from "react";
import { Button, fieldClass } from "@/components/ui";
import { addPasskey, authPost, useServerSession, type AuthReply, type Passkey } from "@/lib/server-auth";
import { qrDataUrl } from "@/lib/phone-link/qr";
import { downloadBlob } from "@/lib/download";
import { GoogleLink } from "@/components/google-link";

/** Account security for server login: authenticator-app 2FA and password change. Renders nothing when the server login is off. */
export function ServerSecurity() {
  const session = useServerSession();
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [setup, setSetup] = useState<{ secret: string; qr: string } | null>(null);
  const [code, setCode] = useState("");
  const [pw, setPw] = useState("");
  const [cur, setCur] = useState(""); const [next, setNext] = useState("");
  const [codes, setCodes] = useState<string[] | null>(null);
  const [msg, setMsg] = useState("");
  const [keys, setKeys] = useState<Passkey[]>([]);
  const [stepUp, setStepUp] = useState(false);
  const [proof, setProof] = useState(""); const [proofCode, setProofCode] = useState("");
  const signedIn = session?.stage === "full";
  const loadKeys = () => authPost("passkey-list").then((r) => { if (r.passkeys) setKeys(r.passkeys); });
  useEffect(() => { if (signedIn) void loadKeys(); }, [signedIn]);
  if (!session?.enabled || session.stage !== "full") return null;
  const on = enabled ?? session.user?.totpEnabled ?? false;

  /** The error to show; a change that needs a fresh proof of identity opens the box for it. */
  const failed = (r: AuthReply, fallback: string) => { if (r.code === "STEP_UP_REQUIRED") setStepUp(true); setMsg(r.error ?? fallback); };
  async function prove() {
    const r = await authPost("reauth", { password: proof, ...(proofCode ? { code: cleanOtp(proofCode) } : {}) });
    if (r.ok) { setStepUp(false); setProof(""); setProofCode(""); setMsg("Confirmed. Try that again."); } else setMsg(r.error ?? "Could not confirm.");
  }
  async function newKey() {
    const r = await addPasskey("Passkey");
    if (r.ok) { setMsg("Passkey added. Every other device was signed out."); await loadKeys(); } else failed(r, "Could not add a passkey.");
  }
  async function dropKey(id: string) {
    const r = await authPost("passkey-remove", { id });
    if (r.ok) { setMsg("Passkey removed. Every other device was signed out."); await loadKeys(); } else failed(r, "Could not remove it.");
  }
  async function everywhere() {
    const r = await authPost("logout-all");
    // A full page load on purpose: nothing from the signed-out session may stay in memory.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    if (r.ok) window.location.assign("/log-in"); else failed(r, "Could not sign out.");
  }

  async function begin() {
    setMsg("");
    const r = await authPost("totp-setup", { password: pw });
    if (r.ok && r.secret && r.uri) { setSetup({ secret: r.secret, qr: qrDataUrl(r.uri) }); setPw(""); } else failed(r, "Could not start setup.");
  }
  async function confirm() {
    const r = await authPost("totp-enable", { code: cleanOtp(code) });
    if (r.ok && r.recoveryCodes) { setCodes(r.recoveryCodes); setEnabled(true); setSetup(null); setCode(""); setMsg(""); } else failed(r, "That code is not right.");
  }
  async function disable() {
    const r = await authPost("totp-disable", { password: pw });
    if (r.ok) { setEnabled(false); setPw(""); setMsg("Two-step sign-in is off."); } else failed(r, "Could not turn it off.");
  }
  async function changePw() {
    const r = await authPost("password", { current: cur, next });
    if (r.ok) { setCur(""); setNext(""); setMsg("Password changed. Every other device was signed out."); } else failed(r, "Could not change the password.");
  }

  return (
    <div className="space-y-4 rounded-xl border border-line p-4 text-sm" data-testid="server-security">
      <div><p className="font-semibold">Sign-in security</p><p className="text-muted-foreground">Signed in as {session.user?.email}. Two-step sign-in asks for a code from an authenticator app after your password.</p></div>
      {!on && !setup && (
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-48 flex-1"><label htmlFor="totp-on-pw" className="mb-1 block font-medium">Password, to set up two-step sign-in</label><input id="totp-on-pw" type="password" autoComplete="current-password" className={fieldClass} value={pw} onChange={(e) => setPw(e.target.value)} /></div>
          <Button disabled={!pw} onClick={() => void begin()}>Set up two-step sign-in</Button>
        </div>
      )}
      {setup && (
        <div className="space-y-2">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={setup.qr} alt="QR code for your authenticator app" width={176} height={176} className="rounded bg-white p-1" />
          <p className="text-xs text-muted-foreground">Scan it with an authenticator app, or type this key: <code className="break-all">{setup.secret}</code></p>
          <label htmlFor="totp-code" className="block font-medium">6-digit code</label>
          <input id="totp-code" inputMode="numeric" autoComplete="one-time-code" className={fieldClass} value={code} onChange={(e) => { const c = cleanOtp(e.target.value); setCode(/^\d{6}$/.test(c) ? c : e.target.value.replace(/\D/g, "").slice(0, 6)); }} />
          <Button variant="primary" disabled={code.length !== 6} onClick={() => void confirm()}>Turn on</Button>
        </div>
      )}
      {codes && (
        <div role="status" className="space-y-2 rounded-lg bg-muted p-3">
          <p className="font-medium">Save your recovery codes now. Each works once, and they are not shown again.</p>
          <p className="font-mono text-xs leading-6">{codes.join("  ")}</p>
          <Button size="sm" onClick={() => downloadBlob(codes.join("\n") + "\n", "overbill-recovery-codes.txt", "text/plain")}>Download codes</Button>
        </div>
      )}
      {on && !setup && (
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-48 flex-1"><label htmlFor="totp-off-pw" className="mb-1 block font-medium">Password, to turn it off</label><input id="totp-off-pw" type="password" autoComplete="current-password" className={fieldClass} value={pw} onChange={(e) => setPw(e.target.value)} /></div>
          <Button variant="danger" disabled={!pw} onClick={() => void disable()}>Turn off two-step</Button>
        </div>
      )}
      <div className="grid gap-2 sm:grid-cols-2">
        <div><label htmlFor="pw-cur" className="mb-1 block font-medium">Current password</label><input id="pw-cur" type="password" autoComplete="current-password" className={fieldClass} value={cur} onChange={(e) => setCur(e.target.value)} /></div>
        <div><label htmlFor="pw-new" className="mb-1 block font-medium">New password (12+ characters)</label><input id="pw-new" type="password" autoComplete="new-password" className={fieldClass} value={next} onChange={(e) => setNext(e.target.value)} /></div>
      </div>
      <Button disabled={!cur || next.length < 12} onClick={() => void changePw()}>Change password</Button>
      <div className="space-y-2">
        <p className="font-medium">Passkeys</p>
        <p className="text-muted-foreground">Sign in with a fingerprint, face or device PIN instead of a password.</p>
        {keys.map((k) => (
          <div key={k.id} className="flex items-center justify-between gap-2"><span>{k.name}, added {new Date(k.createdAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}</span><Button size="sm" variant="danger" onClick={() => void dropKey(k.id)}>Remove</Button></div>
        ))}
        <Button onClick={() => void newKey()}>Add a passkey</Button>
      </div>
      <GoogleLink onRefused={failed} />
      <Button onClick={() => void everywhere()}>Log out all devices</Button>
      {stepUp && (
        <div className="grid gap-2 rounded-lg bg-muted p-3 sm:grid-cols-2">
          <div><label htmlFor="proof-pw" className="mb-1 block font-medium">Confirm your password</label><input id="proof-pw" type="password" autoComplete="current-password" className={fieldClass} value={proof} onChange={(e) => setProof(e.target.value)} /></div>
          {on && <div><label htmlFor="proof-code" className="mb-1 block font-medium">Code from your app</label><input id="proof-code" autoComplete="one-time-code" maxLength={20} className={fieldClass} value={proofCode} onChange={(e) => setProofCode(e.target.value)} /></div>}
          <Button disabled={!proof || (on && !proofCode)} onClick={() => void prove()}>Confirm</Button>
        </div>
      )}
      {msg && <p role="alert" className="text-muted-foreground">{msg}</p>}
    </div>
  );
}
