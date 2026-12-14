"use client";
import { useEffect, useState } from "react";

/** Browser side of the login server (src/app/api/auth). Every request is same-origin JSON with the header the server requires. */
export type ServerSession = { enabled: boolean; stage: "none" | "mfa" | "reset" | "full"; user?: { email: string; name: string; totpEnabled: boolean } };
export type AuthReply = { ok: boolean; error?: string; stage?: "mfa" | "reset" | "full" | "verify"; user?: ServerSession["user"]; secret?: string; uri?: string; recoveryCodes?: string[] };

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
    return { enabled: j.enabled === true, stage: j.stage ?? "none", user: j.user };
  } catch { return { enabled: false, stage: "none" }; }
}

/** null while loading. */
export function useServerSession(): ServerSession | null {
  const [s, setS] = useState<ServerSession | null>(null);
  useEffect(() => { let alive = true; void fetchSession().then((x) => { if (alive) setS(x); }); return () => { alive = false; }; }, []);
  return s;
}
