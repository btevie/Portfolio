"use client";
import { useState } from "react";
import { Button, fieldClass } from "@/components/ui";
import { authPost, useServerSession } from "@/lib/server-auth";
import { qrDataUrl } from "@/lib/phone-link/qr";
import { downloadBlob } from "@/lib/download";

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
  if (!session?.enabled || session.stage !== "full") return null;
  const on = enabled ?? session.user?.totpEnabled ?? false;

  async function begin() {
    setMsg("");
    const r = await authPost("totp-setup", { password: pw });
    if (r.ok && r.secret && r.uri) { setSetup({ secret: r.secret, qr: qrDataUrl(r.uri) }); setPw(""); } else setMsg(r.error ?? "Could not start setup.");
  }
  async function confirm() {
    const r = await authPost("totp-enable", { code });
    if (r.ok && r.recoveryCodes) { setCodes(r.recoveryCodes); setEnabled(true); setSetup(null); setCode(""); setMsg(""); } else setMsg(r.error ?? "That code is not right.");
  }
  async function disable() {
    const r = await authPost("totp-disable", { password: pw });
    if (r.ok) { setEnabled(false); setPw(""); setMsg("Two-step sign-in is off."); } else setMsg(r.error ?? "Could not turn it off.");
  }
  async function changePw() {
    const r = await authPost("password", { current: cur, next });
    if (r.ok) { setCur(""); setNext(""); setMsg("Password changed. Every other device was signed out."); } else setMsg(r.error ?? "Could not change the password.");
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
          <input id="totp-code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} className={fieldClass} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} />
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
      {msg && <p role="alert" className="text-muted-foreground">{msg}</p>}
    </div>
  );
}
