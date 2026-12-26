"use client";

import { AnimatePresence, motion } from "framer-motion";
import { Lock, Mail, User } from "lucide-react";
import Link from "next/link";
import { useState, type FormEvent, type ReactNode } from "react";

export type AuthField = { id: string; label: string; placeholder?: string; type?: string; autoComplete?: string; inputMode?: "email" | "text"; value: string; onChange: (v: string) => void; icon: "mail" | "user" | "lock" };

const GoogleMark = () => (
  <svg viewBox="0 0 24 24" className="size-5" aria-hidden><path fill="#4285F4" d="M23.5 12.27c0-.85-.08-1.67-.22-2.45H12v4.64h6.45a5.52 5.52 0 0 1-2.4 3.62v3h3.88c2.27-2.09 3.57-5.17 3.57-8.81z" /><path fill="#34A853" d="M12 24c3.24 0 5.96-1.07 7.95-2.91l-3.88-3c-1.07.72-2.45 1.15-4.07 1.15-3.13 0-5.78-2.11-6.73-4.96H1.27v3.1A12 12 0 0 0 12 24z" /><path fill="#FBBC05" d="M5.27 14.28A7.2 7.2 0 0 1 4.9 12c0-.79.14-1.56.37-2.28v-3.1H1.27A12 12 0 0 0 0 12c0 1.94.46 3.77 1.27 5.38l4-3.1z" /><path fill="#EA4335" d="M12 4.75c1.76 0 3.34.6 4.58 1.79l3.43-3.43C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.27 6.62l4 3.1C6.22 6.86 8.87 4.75 12 4.75z" /></svg>
);

/**
 * Clean, minimal sign-in card (adapted from the 21st.dev "Clean Minimal Sign In").
 * Uses the app's theme tokens so it works in light and dark mode.
 */
export function CleanMinimalSignIn({ mode, title, subtitle, fields, extra, error, notice, submitLabel, onSubmit, onForgot, onGoogle, altAction, footer }: {
  mode: "log-in" | "sign-up";
  title: string;
  /** One line under the title saying what the person gets for filling this in. */
  subtitle?: string;
  fields: AuthField[];
  /** Anything that belongs between the fields and the button. */
  extra?: ReactNode;
  error: string;
  notice?: string;
  submitLabel: string;
  onSubmit: (e: FormEvent) => void;
  onForgot: () => void;
  /** Only passed when Google sign-in is actually configured; no other providers are offered. */
  onGoogle?: () => void;
  altAction: ReactNode;
  footer: ReactNode;
}) {
  const [show, setShow] = useState(false); // one switch for both password boxes, so a typo can be seen before it locks anything
  const firstPassword = fields.find((f) => f.type === "password")?.id;
  return (
    <div className="w-full max-w-sm rounded-[1.75rem] bg-card p-5 text-card-foreground sm:p-8">
      <h1 className="text-center text-2xl font-semibold tracking-tight">{title}</h1>
      {subtitle && <p className="mt-1 text-center text-sm text-muted-foreground">{subtitle}</p>}

      {onGoogle && <>
        <motion.button type="button" whileTap={{ scale: 0.97 }} onClick={onGoogle} className="mt-5 flex h-12 w-full cursor-pointer items-center justify-center gap-2.5 rounded-full border bg-background text-base font-medium transition-colors hover:bg-muted"><GoogleMark />{mode === "log-in" ? "Log in" : "Sign up"} with Google</motion.button>
        <div className="mt-4 flex items-center gap-2">
          <div className="flex-grow border-t border-dashed" />
          <span className="text-xs text-muted-foreground">or</span>
          <div className="flex-grow border-t border-dashed" />
        </div>
      </>}

      <form onSubmit={onSubmit} noValidate className="mt-4 flex flex-col gap-3">
        {fields.map((f) => {
          const FieldIcon = f.icon === "mail" ? Mail : f.icon === "lock" ? Lock : User;
          return (
            <div key={f.id}>
              <div className="mb-1.5 flex items-center justify-between">
                <label htmlFor={f.id} className="block text-sm font-medium">{f.label}</label>
                {f.id === firstPassword && <button type="button" aria-pressed={show} onClick={() => setShow((v) => !v)} className="-my-3 min-h-11 cursor-pointer px-2 text-xs font-semibold text-primary">{show ? "Hide" : "Show"}</button>}
              </div>
              <div className="relative">
                <span className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-muted-foreground"><FieldIcon className="size-4" aria-hidden /></span>
                <input id={f.id} type={f.type === "password" && show ? "text" : f.type ?? "text"} autoCapitalize={f.type ? "none" : undefined} spellCheck={f.type ? false : undefined} inputMode={f.inputMode} autoComplete={f.autoComplete} placeholder={f.placeholder} value={f.value} onChange={(e) => f.onChange(e.target.value)}
                  className="h-12 w-full rounded-xl border border-input bg-background pr-3 pl-10 text-base outline-none focus-visible:ring-2 focus-visible:ring-ring" />
              </div>
            </div>
          );
        })}
        {/* Trap for form-filling bots: hidden from people and screen readers. */}
        <input type="text" name="website" tabIndex={-1} autoComplete="off" aria-hidden className="hidden" />
        {extra}
        {mode === "log-in" && <div className="flex justify-end"><button type="button" onClick={onForgot} className="inline-flex min-h-11 cursor-pointer items-center text-xs font-medium hover:underline">Forgot password?</button></div>}
        <AnimatePresence mode="wait" initial={false}>
          {error ? (
            <motion.p key={error} role="alert" initial={{ opacity: 0, x: 0 }} animate={{ opacity: 1, x: [0, -8, 8, -5, 5, 0] }} exit={{ opacity: 0 }} transition={{ duration: 0.4 }} className="text-sm font-medium text-bad">{error}</motion.p>
          ) : notice ? (
            <motion.p key={notice} role="status" initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="text-sm text-muted-foreground">{notice}</motion.p>
          ) : null}
        </AnimatePresence>
        <motion.button whileTap={{ scale: 0.97 }} type="submit" className="mt-1 h-12 w-full cursor-pointer rounded-full bg-primary text-base font-semibold text-primary-foreground transition-colors hover:bg-primary-hover">{submitLabel}</motion.button>
        {mode === "log-in" && <p className="text-center text-xs text-muted-foreground">
          By clicking ‘Log in’ you agree to our <Link href="/terms" className="font-medium text-foreground underline underline-offset-2">Terms</Link> and <Link href="/privacy" className="font-medium text-foreground underline underline-offset-2">Privacy Policy</Link>
        </p>}
      </form>

      <div className="mt-3 grid gap-2">{altAction}</div>
      <div className="mt-2 text-center text-sm text-muted-foreground">{footer}</div>
    </div>
  );
}
