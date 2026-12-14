"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useSyncExternalStore } from "react";
import { actions, useAppState } from "@/lib/data/store";
import { GOOGLE_CLIENT_ID, googleIdToken, signInWithGoogle } from "@/lib/google-signin";
import { startGetStarted } from "@/lib/get-started";
import { CleanMinimalSignIn } from "@/components/ui/clean-minimal-sign-in";
import { Avatar } from "@/components/avatar";
import { ProfilePictureDialog } from "@/components/profile-picture-dialog";
import { Button, Modal } from "@/components/ui";
import { ThemeToggle } from "@/components/theme-toggle";
import { authPost, passkeySignIn, useServerSession } from "@/lib/server-auth";
import { BotCheck, botCheckKey } from "@/components/bot-check";
import { guessablePassword, hasPassword, setPassword as savePassword, verifyPassword, waitSeconds } from "@/lib/local-auth";
import { enableVault, vaultEnabled } from "@/lib/data/vault-session";
import { leakedPassword } from "@/lib/breach";
import { getSnapshotState } from "@/lib/data/store";
import { MIN_PASSPHRASE, passphraseProblem } from "@/lib/vault";

/** The token from an emailed password-reset link (/log-in#reset=...), or "". */
const resetLinkToken = () => /^#reset=([\w-]+)$/.exec(window.location.hash)?.[1] ?? "";

/** Log in / sign up for a browser-only app: the "account" is the profile saved on this device. Signing up turns on the lock: the data is encrypted with the password, and the app asks for it again after a reload or a while away. There is no recovery, so sign-up makes the person confirm that. */
const onHash = (cb: () => void) => { window.addEventListener("hashchange", cb); return () => window.removeEventListener("hashchange", cb); };
/** The token from an emailed confirmation link (/log-in#confirm=...), or "". */
const linkToken = () => /^#confirm=([\w-]+)$/.exec(window.location.hash)?.[1] ?? "";

export function AuthForm({ mode }: { mode: "log-in" | "sign-up" }) {
  const router = useRouter();
  const appState = useAppState();
  const user = appState.user;
  const [ask, setAsk] = useState(false);
  // Nothing but the fictional sample set is saved here: ask before showing it, instead of just showing it.
  const sampleOnly = appState.invoices.length > 0 && appState.invoices.every((i) => i.source === "demo");
  const finish = () => { startGetStarted(); if (sampleOnly) setAsk(true); else router.push("/dashboard"); };
  const up = mode === "sign-up";
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [understood, setUnderstood] = useState(false);
  const [terms, setTerms] = useState(false);
  const [handling, setHandling] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [picDialog, setPicDialog] = useState(false);
  const server = useServerSession();
  const [mfa, setMfa] = useState(false);
  const [code, setCode] = useState("");
  const [reset, setReset] = useState(false);
  const [fresh, setFresh] = useState("");
  const token = useSyncExternalStore(onHash, linkToken, () => "");
  const resetToken = useSyncExternalStore(onHash, resetLinkToken, () => "");
  const [challenge, setChallenge] = useState("");
  const [setupCode, setSetupCode] = useState("");
  const [askBot, setAskBot] = useState(false);
  const [botRound, setBotRound] = useState(0); // a bot-check answer works once: a new widget for the next try
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const clean = email.trim();
    if (up && !agreed()) return;
    if (!clean || !password) { setError("Enter both your email and a password."); return; }
    if (!/^\S+@\S+\.\S+$/.test(clean)) { setError("Enter a valid email address."); return; }
    const website = String(new FormData(e.currentTarget as HTMLFormElement).get("website") ?? ""); // a field people never see; bots fill it
    if (website) return;
    if (up && await leakedPassword(password)) { setError("That password has appeared in a data leak. Choose a different one."); return; }
    if (server?.enabled) {
      if (up && password !== again) { setError("The two passwords don’t match."); return; }
      // Server login: the password is checked by the server (Argon2id, rate limited). It never touches this browser's storage.
      const r = await authPost(up ? "signup" : "login", { email: clean, password, ...(up ? { name: name.trim() } : {}), website, ...(challenge ? { challenge } : {}), ...(up && setupCode ? { setupCode: setupCode.trim() } : {}) });
      setPassword(""); setChallenge(""); setBotRound((n) => n + 1);
      if (r.code === "BOT_CHECK_REQUIRED") setAskBot(true);
      if (!r.ok) { setError(r.error ?? "Could not sign in."); return; }
      if (r.stage === "mfa") { setMfa(true); return; }
      if (r.stage === "reset") { setReset(true); return; }
      if (r.stage === "verify") { setAgain(""); setNotice("Check your email to finish signing up. The link works for one hour."); return; }
      if (r.user) actions.updateUser({ name: r.user.name, email: r.user.email, company: user.company });
      finish(); return;
    }
    if (up) {
      if (busy) return;
      // Someone at an open app must not be able to re-encrypt the owner's data with a new password.
      if (vaultEnabled()) { setError("This device already has a password. Turn the lock off in Settings first."); return; }
      if (!name.trim()) { setError("Enter your name."); return; }
      const weak = passphraseProblem(password);
      if (weak) { setError(weak.replaceAll("passphrase", "password")); return; }
      const guessable = guessablePassword(password, clean, name);
      if (guessable) { setError(guessable); return; }
      if (password !== again) { setError("The two passwords don’t match."); return; }
      if (!understood) { setError("Tick the box to confirm you will remember your password."); return; }
      setBusy(true);
      try {
        actions.updateUser({ name: name.trim(), email: clean, company: user.company });
        await savePassword(password);
        await enableVault(password, () => JSON.stringify(getSnapshotState())); // encrypts everything saved here
        setPassword(""); setAgain("");
      } catch (err) { setError(err instanceof Error ? err.message : "Could not secure your data. Please try again."); setBusy(false); return; }
      setBusy(false);
    } else {
      const w = waitSeconds();
      if (w > 0) { setError(`Too many attempts. Try again in ${w} seconds.`); return; }
      // A typed password is never adopted as the new one. Every failure reads the same, so it never says whether an email is saved here.
      const known = clean.toLowerCase() === user.email.toLowerCase();
      if (!known || !hasPassword() || !(await verifyPassword(password))) { setError("Email or password is incorrect. New on this device? Sign up first."); return; }
    }
    finish();
  }

  async function submitCode(e: React.FormEvent) {
    e.preventDefault();
    const r = await authPost("login-totp", { code: code.trim() });
    setCode("");
    if (!r.ok) { setError(r.error ?? "That code is not right."); if (/sign in again/i.test(r.error ?? "")) setMfa(false); return; }
    if (r.stage === "reset") { setMfa(false); setReset(true); return; }
    if (r.user) actions.updateUser({ name: r.user.name, email: r.user.email, company: user.company });
    finish();
  }

  async function submitReset(e: React.FormEvent) {
    e.preventDefault();
    const r = await authPost("password-reset", { next: fresh });
    if (!r.ok) { setError(r.error ?? "Could not change the password."); if (/sign in again/i.test(r.error ?? "")) setReset(false); return; }
    setFresh("");
    if (r.user) actions.updateUser({ name: r.user.name, email: r.user.email, company: user.company });
    finish();
  }

  async function submitConfirm(e: React.FormEvent) {
    e.preventDefault();
    const r = await authPost("confirm", { token, password });
    setPassword("");
    if (!r.ok) { setError(r.error ?? "Could not confirm your account."); return; }
    window.history.replaceState(null, "", window.location.pathname);
    if (r.user) actions.updateUser({ name: r.user.name, email: r.user.email, company: user.company });
    finish();
  }

  async function onPasskey() {
    setError(""); setNotice("");
    const r = await passkeySignIn();
    if (!r.ok) { setError(r.error ?? "That passkey was not accepted."); return; }
    if (r.user) actions.updateUser({ name: r.user.name, email: r.user.email, company: user.company });
    finish();
  }

  async function sendResetLink() {
    setError(""); setNotice("");
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) { setError("Enter your email address first."); return; }
    const r = await authPost("forgot", { email: email.trim(), ...(challenge ? { challenge } : {}) });
    setChallenge(""); setBotRound((n) => n + 1);
    if (r.code === "BOT_CHECK_REQUIRED") setAskBot(true);
    if (r.ok) setNotice(r.message ?? "Check your email."); else setError(r.error ?? "Could not send the link.");
  }

  async function submitResetLink(e: React.FormEvent) {
    e.preventDefault();
    const r = await authPost("forgot-confirm", { token: resetToken, next: fresh });
    if (!r.ok) { setError(r.error ?? "Could not change the password."); return; }
    setFresh(""); setError("");
    window.history.replaceState(null, "", window.location.pathname);
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    setNotice("Password changed. Log in with the new one.");
  }

  /** Sign-up needs both boxes, whichever way the person signs up. */
  function agreed() {
    if (terms && handling) return true;
    setError("Tick both boxes: the Terms and Privacy Policy, and how your bills are handled.");
    return false;
  }

  async function onGoogle() {
    setError(""); setNotice("");
    if (up) {
      if (!agreed()) return;
      // Same rule as password sign-up: someone at an open app must not be able to replace the owner's profile.
      if (vaultEnabled()) { setError("This device already has a password. Turn the lock off in Settings first."); return; }
    }
    try {
      if (server?.enabled) {
        // Server login: the server checks Google's token and only lets in an account that linked it first.
        const start = await authPost("google/nonce", { purpose: "login" });
        if (!start.ok || !start.nonce) { setError(start.error ?? "Google sign-in is not available."); return; }
        const r = await authPost("google/login", { idToken: await googleIdToken(start.nonce) });
        if (!r.ok) { setError(r.error ?? "Could not sign in."); return; }
        if (r.stage === "mfa") { setMfa(true); return; }
        if (r.user) actions.updateUser({ name: r.user.name, email: r.user.email, company: user.company });
        finish(); return;
      }
      const g = await signInWithGoogle();
      actions.updateUser({ name: g.name, email: g.email, company: user.company, ...(g.picture ? { picture: g.picture } : {}) });
      finish();
    } catch (e) { setError(e instanceof Error ? e.message : "Google sign-in failed."); }
  }

  return (
    <div className="flex min-h-dvh flex-col bg-card px-4 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))] text-foreground sm:px-5 sm:py-6 dark:bg-background [font-family:var(--font-display),system-ui,sans-serif]">
      <header className="mx-auto flex w-full max-w-5xl items-center justify-between">
        <Link href="/" className="flex min-h-11 items-center gap-2.5" aria-label="Overbill home">
          {/* eslint-disable-next-line @next/next/no-img-element -- small local icon */}
          <img src="/owl.png" alt="" width={36} height={36} className="size-9 object-contain" />
          <span className="text-2xl font-semibold tracking-tight">Overbill</span>
        </Link>
        <ThemeToggle className="size-11 rounded-full" />
      </header>

      <main className="flex flex-1 items-start justify-center pt-6 pb-4 sm:items-center sm:py-8">
        {token && server?.enabled ? (
          <form onSubmit={submitConfirm} className="w-full max-w-sm space-y-3 rounded-2xl border bg-card p-6" data-testid="confirm-form">
            <h1 className="text-xl font-semibold">Confirm your account</h1>
            <p className="text-sm text-muted-foreground">Enter the password you chose when you signed up.</p>
            <label htmlFor="confirm-password" className="sr-only">Password</label>
            <input id="confirm-password" type="password" autoFocus autoComplete="current-password" maxLength={128} value={password} onChange={(e) => { setPassword(e.target.value); setError(""); }} className="h-12 w-full rounded-xl border bg-background px-3 text-base" />
            {error && <p role="alert" className="text-sm text-bad">{error}</p>}
            <Button type="submit" variant="primary" className="min-h-11 w-full" disabled={!password}>Confirm</Button>
          </form>
        ) : resetToken && server?.enabled ? (
          <form onSubmit={submitResetLink} className="w-full max-w-sm space-y-3 rounded-2xl border bg-card p-6" data-testid="reset-link-form">
            <h1 className="text-xl font-semibold">Choose a new password</h1>
            <label htmlFor="reset-link-password" className="sr-only">New password</label>
            <input id="reset-link-password" type="password" autoFocus autoComplete="new-password" maxLength={128} placeholder="12+ characters" value={fresh} onChange={(e) => { setFresh(e.target.value); setError(""); }} className="h-12 w-full rounded-xl border bg-background px-3 text-base" />
            {error && <p role="alert" className="text-sm text-bad">{error}</p>}
            <Button type="submit" variant="primary" className="min-h-11 w-full" disabled={fresh.length < 12}>Save password</Button>
          </form>
        ) : reset ? (
          <form onSubmit={submitReset} className="w-full max-w-sm space-y-3 rounded-2xl border bg-card p-6" data-testid="reset-form">
            <h1 className="text-xl font-semibold">Choose a new password</h1>
            <p className="text-sm text-muted-foreground">Your password has appeared in a known data leak. Pick a new one to finish signing in.</p>
            <label htmlFor="reset-password" className="sr-only">New password</label>
            <input id="reset-password" type="password" autoFocus autoComplete="new-password" maxLength={128} placeholder="12+ characters" value={fresh} onChange={(e) => { setFresh(e.target.value); setError(""); }} className="h-12 w-full rounded-xl border bg-background px-3 text-base" />
            {error && <p role="alert" className="text-sm text-bad">{error}</p>}
            <Button type="submit" variant="primary" className="min-h-11 w-full" disabled={fresh.length < 12}>Save and sign in</Button>
          </form>
        ) : mfa ? (
          <form onSubmit={submitCode} className="w-full max-w-sm space-y-3 rounded-2xl border bg-card p-6" data-testid="mfa-form">
            <h1 className="text-xl font-semibold">Two-step sign-in</h1>
            <p className="text-sm text-muted-foreground">Enter the 6-digit code from your authenticator app, or one of your recovery codes.</p>
            <label htmlFor="mfa-code" className="sr-only">Code</label>
            <input id="mfa-code" autoFocus autoComplete="one-time-code" maxLength={20} value={code} onChange={(e) => { setCode(e.target.value); setError(""); }} className="h-12 w-full rounded-xl border bg-background px-3 text-lg tracking-widest" />
            {error && <p role="alert" className="text-sm text-bad">{error}</p>}
            <Button type="submit" variant="primary" className="min-h-11 w-full" disabled={!code.trim()}>Continue</Button>
          </form>
        ) : <CleanMinimalSignIn
          mode={mode}
          avatar={up ? (
            <button type="button" onClick={() => setPicDialog(true)} aria-label="Add a profile picture" className="group relative cursor-pointer rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <Avatar name={name} email={email} picture={user.picture} size={64} />
              <span className="absolute inset-0 grid place-items-center rounded-full bg-black/45 text-xs font-medium text-white opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">Change</span>
            </button>
          ) : undefined}
          title={up ? "Sign up now. It’s free!" : "Welcome back"}
          notice={notice}
          fields={[
            ...(up ? [{ id: "a-name", label: "Name", placeholder: "Alex Morgan", autoComplete: "name", value: name, icon: "user" as const, onChange: (v: string) => { setName(v); setError(""); } }] : []),
            { id: "a-email", label: "Email", placeholder: "name@company.com", type: "email", inputMode: "email" as const, autoComplete: "username", value: email, icon: "mail" as const, onChange: (v: string) => { setEmail(v); setError(""); } },
            { id: "a-password", label: "Password", placeholder: up ? `At least ${MIN_PASSPHRASE} characters` : "Enter your password", type: "password", autoComplete: up ? "new-password" : "current-password", value: password, icon: "lock" as const, onChange: (v: string) => { setPassword(v); setError(""); } },
            ...(up ? [{ id: "a-again", label: "Repeat password", placeholder: "Type it again", type: "password", autoComplete: "new-password", value: again, icon: "lock" as const, onChange: (v: string) => { setAgain(v); setError(""); } }] : []),
          ]}
          extra={<>{server?.enabled ? (
            <div className="space-y-2">
              {up && server.setup && (
                <div>
                  <label htmlFor="a-setup" className="mb-1 block text-sm font-medium">Setup code, from the server’s settings</label>
                  <input id="a-setup" type="password" autoComplete="off" maxLength={200} value={setupCode} onChange={(e) => { setSetupCode(e.target.value); setError(""); }} className="h-12 w-full rounded-xl border bg-background px-3 text-base" />
                </div>
              )}
              {botCheckKey && (up || askBot) && <BotCheck key={botRound} onToken={setChallenge} />}
              {!up && <Button type="button" className="min-h-11 w-full" onClick={() => void onPasskey()}>Sign in with a passkey</Button>}
            </div>
          ) : up ? (
            <label className="flex min-h-11 cursor-pointer items-start gap-3 text-sm"><input type="checkbox" className="mt-0.5 size-5 shrink-0 accent-[var(--primary)]" aria-required="true" checked={understood} onChange={(e) => { setUnderstood(e.target.checked); setError(""); }} />I understand: if I forget this password, nobody can recover my bills.</label>
          ) : undefined}{up && (
            <fieldset className="space-y-2 text-sm">
              <legend className="sr-only">Before you sign up</legend>
              <label className="flex min-h-11 cursor-pointer items-start gap-3"><input type="checkbox" className="mt-0.5 size-5 shrink-0 accent-[var(--primary)]" aria-required="true" checked={terms} onChange={(e) => { setTerms(e.target.checked); setError(""); }} /><span>I agree to the <Link href="/terms" className="font-medium underline underline-offset-2">Terms</Link> and <Link href="/privacy" className="font-medium underline underline-offset-2">Privacy Policy</Link>.</span></label>
              <label className="flex min-h-11 cursor-pointer items-start gap-3"><input type="checkbox" className="mt-0.5 size-5 shrink-0 accent-[var(--primary)]" aria-required="true" checked={handling} onChange={(e) => { setHandling(e.target.checked); setError(""); }} /><span>I understand how my bills are handled: files are read and not kept; the details read from them are saved in this browser, {server?.enabled ? "encrypted only once I turn on the lock" : GOOGLE_CLIENT_ID ? "encrypted with my password (if I sign up with Google, not encrypted until I turn on the lock)" : "encrypted with my password"}.</span></label>
              <p className="text-xs text-muted-foreground">Overbill gives information only, not legal, tax or financial advice.</p>
            </fieldset>
          )}</>}
          error={error}
          onForgot={server?.enabled ? () => void sendResetLink() : () => { setError(""); setNotice("There is no reset because there is no online copy of your data. Sign up again to set a new local password (your saved data stays unless you clear it)."); }}
          onGoogle={GOOGLE_CLIENT_ID && (!up || (server && !server.enabled)) ? onGoogle : undefined} // the login server does not create accounts from Google
          submitLabel={busy ? "Securing your data…" : up ? "Sign up" : "Log in"}
          onSubmit={submit}
          altAction={<Link href="/demo" className="inline-flex h-12 items-center justify-center rounded-xl border bg-background text-base font-semibold transition-colors hover:bg-muted">Try sample data</Link>}
          footer={<>{up ? "Already set up? " : "New here? "}<Link href={up ? "/log-in" : "/sign-up"} className="inline-flex min-h-11 items-center px-1 font-semibold text-primary hover:underline">{up ? "Log in" : "Sign up now"}</Link></>}
        />}
      </main>
      <ProfilePictureDialog open={picDialog} onClose={() => setPicDialog(false)} name={name || undefined} />
      <Modal open={ask} onClose={() => setAsk(false)} title="Start with sample data?">
        <p className="text-sm text-muted-foreground">Sample data is a set of fictional vendors and invoices so you can look around first. You can load it or clear it any time from your profile menu.</p>
        <div className="mt-5 grid gap-2 sm:flex sm:justify-end">
          <Button onClick={() => { actions.removeSample(); router.push("/dashboard"); }}>Start empty</Button>
          <Button variant="primary" onClick={() => router.push("/dashboard")}>Use sample data</Button>
        </div>
      </Modal>
    </div>
  );
}
