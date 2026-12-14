"use client";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui";
import { GOOGLE_CLIENT_ID, googleIdToken } from "@/lib/google-signin";
import { authPost, type AuthReply } from "@/lib/server-auth";

/** Link or remove a Google sign-in for the server account. Nothing shows unless Google sign-in is set up. */
export function GoogleLink({ onRefused }: { onRefused: (r: AuthReply, fallback: string) => void }) {
  const [linked, setLinked] = useState<{ issuer: string; subject: string }[]>([]);
  const [msg, setMsg] = useState("");
  useEffect(() => { if (GOOGLE_CLIENT_ID) void authPost("google/list").then((r) => { if (r.linked) setLinked(r.linked); }); }, []);
  if (!GOOGLE_CLIENT_ID) return null;

  async function link() {
    setMsg("");
    const start = await authPost("google/nonce", { purpose: "link" });
    if (!start.ok || !start.nonce) { onRefused(start, "Could not start."); return; }
    try {
      const r = await authPost("google/link", { idToken: await googleIdToken(start.nonce) });
      if (r.ok && r.linked) { setLinked(r.linked); setMsg("Google sign-in linked. Every other device was signed out."); } else onRefused(r, "Could not link Google.");
    } catch (e) { setMsg(e instanceof Error ? e.message : "Google sign-in failed."); }
  }
  async function unlink(one: { issuer: string; subject: string }) {
    const r = await authPost("google/unlink", one);
    if (r.ok && r.linked) { setLinked(r.linked); setMsg("Google sign-in removed. Every other device was signed out."); } else onRefused(r, "Could not remove it.");
  }

  return (
    <div className="space-y-2">
      <p className="font-medium">Google sign-in</p>
      {linked.length ? linked.map((l) => (
        <div key={l.subject} className="flex items-center justify-between gap-2"><span>A Google account is linked.</span><Button size="sm" variant="danger" onClick={() => void unlink(l)}>Remove</Button></div>
      )) : <Button onClick={() => void link()}>Link Google</Button>}
      {msg && <p role="status" className="text-muted-foreground">{msg}</p>}
    </div>
  );
}
