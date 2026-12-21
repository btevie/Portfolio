"use client";
import { deliver } from "@/lib/drop-inbox";

/** Browser side of the mail inbox (src/app/api/inbox, src/app/api/gmail). */
export type InboxItem = { id: string; source: "forward" | "gmail"; status: "ready" | "skipped"; receivedAt: number; sender: string; subject: string; filename: string; size: number; note: string };
export type GmailState = { configured: boolean; connected: boolean; email?: string; lastScan?: number | null };
export type InboxReply = { ok: boolean; error?: string; code?: string; enabled?: boolean; address?: string | null; keepDays?: number; items?: InboxItem[]; gmail?: GmailState; url?: string; base64?: string; filename?: string; looked?: number; added?: number; skippedMedical?: number; duplicates?: number; full?: boolean };

export async function inboxPost(area: "inbox" | "gmail", action: string, body: Record<string, unknown> = {}): Promise<InboxReply> {
  try {
    const r = await fetch(`/api/${area}/${action}`, { method: "POST", credentials: "same-origin", cache: "no-store", headers: { "content-type": "application/json", "x-overbill-csrf": "1" }, body: JSON.stringify(body) });
    return (await r.json()) as InboxReply;
  } catch { return { ok: false, error: "Could not reach the server." }; }
}

const MIME: Record<string, string> = { pdf: "application/pdf", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", csv: "text/csv", xml: "application/xml", txt: "text/plain", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" };

/** Copies the waiting bills onto this device and hands them to the checker. A bill leaves the server only after the checker has taken it. */
export async function pullBills(items: InboxItem[]): Promise<{ files: File[]; failed: number }> {
  const files: File[] = []; const pulled: string[] = []; let failed = 0;
  for (const it of items.filter((i) => i.status === "ready")) {
    const r = await inboxPost("inbox", "content", { id: it.id });
    if (!r.ok || !r.base64 || !r.filename) { failed++; continue; }
    const bytes = Uint8Array.from(atob(r.base64), (c) => c.charCodeAt(0));
    files.push(new File([bytes], r.filename, { type: MIME[r.filename.split(".").pop()!.toLowerCase()] ?? "application/octet-stream" }));
    pulled.push(it.id);
  }
  // The server copy goes only after the upload flow confirms it has the files. If the person leaves first, the bills simply stay waiting.
  if (files.length) deliver({ files, text: "", taken: () => { void (async () => { for (const id of pulled) await inboxPost("inbox", "remove", { id }); })(); } });
  return { files, failed };
}
