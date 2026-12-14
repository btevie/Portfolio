"use client";
import { startAuthentication, startRegistration } from "@simplewebauthn/browser";
import { useEffect, useState } from "react";

/** Browser side of the login server (src/app/api/auth). Every request is same-origin JSON with the header the server requires. */
export type ServerSession = { enabled: boolean; stage: "none" | "mfa" | "reset" | "full"; user?: { email: string; name: string; totpEnabled: boolean }; /** No owner yet, and claiming the server takes its setup code. */ setup?: boolean };
export type Passkey = { id: string; name: string; createdAt: number };
export type AuthReply = { nonce?: string; linked?: { issuer: string; subject: string }[]; code?: "STEP_UP_REQUIRED" | "BOT_CHECK_REQUIRED" | "PASSWORD_COMPROMISED_RESET_REQUIRED"; message?: string; options?: unknown; passkeys?: Passkey[]; ok: boolean; error?: string; stage?: "mfa" | "reset" | "full" | "verify"; user?: ServerSession["user"]; secret?: string; uri?: string; recoveryCodes?: string[] };

export async function authPost(action: string, body: Record<string, unknown> = {}): Promise<AuthReply> {
  try {
    const r = await fetch(`/api/auth/${action}`, { method: "POST", credentials: "same-origin", cache: "no-store", headers: { "content-type": "application/json", "x-overbill-csrf": "1" }, body: JSON.stringify(body) });
    return (await r.json()) as AuthReply;
  } catch { return { ok: false, error: "Could not reach the server." }; }
}

export async function fetchSession(): Promise<ServerSession> {
  try {
    const r = await fetch("/api/auth/session", { credentials: "same-origin", cache: "no-store" });
    const j = (await r.json()) as Partial<ServerSession>;
    return { enabled: j.enabled === true, stage: j.stage ?? "none", user: j.user, ...(j.setup === true ? { setup: true } : {}) };
  } catch { return { enabled: false, stage: "none" }; }
}

/** Adds a passkey to the signed-in account. The browser asks for a fingerprint, face or PIN. */
export async function addPasskey(name: string): Promise<AuthReply> {
  const start = await authPost("passkey-register-options");
  if (!start.ok || !start.options) return start;
  try {
    const response = await startRegistration({ optionsJSON: start.options as Parameters<typeof startRegistration>[0]["optionsJSON"] });
    return await authPost("passkey-register", { name, response });
  } catch { return { ok: false, error: "The passkey was not created." }; }
}

export async function passkeySignIn(): Promise<AuthReply> {
  const start = await authPost("passkey-login-options");
  if (!start.ok || !start.options) return start;
  try {
    const response = await startAuthentication({ optionsJSON: start.options as Parameters<typeof startAuthentication>[0]["optionsJSON"] });
    return await authPost("passkey-login", { response });
  } catch { return { ok: false, error: "Passkey sign-in was cancelled." }; }
}

/** null while loading. */
export function useServerSession(): ServerSession | null {
  const [s, setS] = useState<ServerSession | null>(null);
  useEffect(() => { let alive = true; void fetchSession().then((x) => { if (alive) setS(x); }); return () => { alive = false; }; }, []);
  return s;
}
