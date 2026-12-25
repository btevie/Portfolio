import { randomBytes, randomUUID } from "node:crypto";
import { isMedicalText } from "@/lib/extraction/medical-text";
import { timingSafeEqualStrings } from "@/lib/crypto/constant-time";
import { getDb, transaction } from "./db";
import { keyed, open, seal } from "./secrets";

/**
 * Bills that arrive by email. Each account has one private address; anything sent to it waits here, sealed at rest, until the person
 * opens the app and pulls it onto their device. Pulling a bill deletes the server copy. Nothing waits longer than KEEP_DAYS.
 *
 * Medical-looking mail is never stored: those bills stay off the server (see `looksMedical`). Only a content-free note that one was skipped
 * is kept: no sender, subject or file name, just a hash so the same message is not counted twice.
 */
export const KEEP_DAYS = 14;
/** A pulled bill leaves an empty marker this long, so the same message is not offered twice. */
const TOMBSTONE_DAYS = 120;
export const MAX_ITEM_BYTES = 8 * 1024 * 1024;
export const MAX_PENDING = 40;
export const MAX_PENDING_BYTES = 120 * 1024 * 1024;
const ALLOWED = /\.(pdf|png|jpe?g|webp|csv|xml|txt|xlsx)$/i;

export type ItemSource = "forward" | "gmail";
export type ItemMeta = { id: string; source: ItemSource; status: "ready" | "skipped"; receivedAt: number; sender: string; subject: string; filename: string; size: number; note: string };

export const inboxDomain = (): string | null => process.env.OVERBILL_INBOX_DOMAIN?.trim().toLowerCase() || null;
export const inboundSecretOk = (given: string | null | undefined): boolean => {
  const secret = process.env.OVERBILL_INBOUND_SECRET;
  return !!secret && secret.length >= 16 && !!given && timingSafeEqualStrings(given, secret);
};
export const inboxEnabled = (): boolean => !!inboxDomain() && !!process.env.OVERBILL_INBOUND_SECRET;

function db() {
  const d = getDb();
  d.exec(`CREATE TABLE IF NOT EXISTS mail_addresses (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      token TEXT NOT NULL UNIQUE, created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS mail_items (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      source TEXT NOT NULL, status TEXT NOT NULL, dedupe TEXT NOT NULL,
      received_at INTEGER NOT NULL, sender TEXT NOT NULL, subject TEXT NOT NULL, filename TEXT NOT NULL,
      size INTEGER NOT NULL, note TEXT NOT NULL, sealed TEXT,
      UNIQUE (user_id, dedupe)
    );
    CREATE INDEX IF NOT EXISTS mail_items_user ON mail_items(user_id, received_at);`);
  return d;
}

const newToken = () => randomBytes(8).toString("base64url").toLowerCase().replace(/[^a-z0-9]/g, "x").slice(0, 10);
export const addressFor = (token: string): string | null => { const domain = inboxDomain(); return domain ? `bills-${token}@${domain}` : null; };

/** The account's address, made on first use. Rotating gives a new one and the old one stops working at once. */
export function addressOf(userId: string, rotate = false): string | null {
  const d = db();
  const row = d.prepare("SELECT token FROM mail_addresses WHERE user_id = ?").get(userId) as { token: string } | undefined;
  if (row && !rotate) return addressFor(row.token);
  const token = newToken();
  d.prepare("INSERT INTO mail_addresses (user_id, token, created_at) VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET token = excluded.token, created_at = excluded.created_at").run(userId, token, Date.now());
  return addressFor(token);
}

/** Which account an incoming recipient belongs to. Unknown and rotated-away addresses give null. */
export function userForRecipient(recipient: string): string | null {
  const m = /^bills-([a-z0-9]{6,20})@([^@\s]+)$/i.exec(recipient.trim().replace(/^.*<|>.*$/g, ""));
  if (!m || m[2].toLowerCase() !== inboxDomain()) return null;
  const row = db().prepare("SELECT user_id FROM mail_addresses WHERE token = ?").get(m[1].toLowerCase()) as { user_id: string } | undefined;
  return row?.user_id ?? null;
}

const MEDICAL = /\b(hospital|clinic|physician|pharmacy|dental|dentist|patient|medical|health ?care|explanation of benefits|eob|lab ?results?|radiolog\w*|ggz|declaratie)\b/i;
/** True when the sender, subject, file name or text suggests a medical bill. Those are never stored. Pictures and PDF contents are not read here. */
export const looksMedical = (...parts: string[]): boolean => {
  const text = parts.join(" ").replace(/_/g, " "); // "factuur_tandarts.pdf"
  return MEDICAL.test(text) || isMedicalText(text);
};

export const sniff = (name: string, bytes: Buffer): boolean => {
  if (!ALLOWED.test(name)) return false;
  if (/\.pdf$/i.test(name)) return bytes.subarray(0, 5).toString("latin1") === "%PDF-";
  if (/\.png$/i.test(name)) return bytes.subarray(1, 4).toString("latin1") === "PNG";
  if (/\.jpe?g$/i.test(name)) return bytes[0] === 0xff && bytes[1] === 0xd8;
  return bytes.length > 0;
};
export const allowedName = (name: string) => ALLOWED.test(name);

export type NewItem = { source: ItemSource; sender: string; subject: string; filename: string; bytes: Buffer; /** Same value twice means the same bill. */ dedupeKey: string };
export type AddResult = "added" | "duplicate" | "skipped_medical" | "too_large" | "full" | "refused";

/** Cleans a file name and keeps its extension when the name is too long, so the type check still sees it. */
const cleanName = (s: string) => {
  const t = s.replace(/[\\/\0-\x1f]/g, "_");
  if (t.length <= 120) return t || "bill";
  const ext = /\.[A-Za-z0-9]{1,5}$/.exec(t)?.[0] ?? "";
  return t.slice(0, 120 - ext.length) + ext;
};
/** Skipped and note rows do not count toward MAX_PENDING, so they get their own cap; the oldest go first. */
const MAX_MARKERS = 200;
function trimMarkers(d: ReturnType<typeof db>, userId: string): void {
  d.prepare("DELETE FROM mail_items WHERE user_id = ? AND status = 'skipped' AND note <> 'taken' AND id NOT IN (SELECT id FROM mail_items WHERE user_id = ? AND status = 'skipped' AND note <> 'taken' ORDER BY received_at DESC LIMIT ?)").run(userId, userId, MAX_MARKERS);
}
const clip = (s: string, n: number) => s.replace(/[\0-\x08\x0b-\x1f]/g, " ").slice(0, n);

export function addItem(userId: string, it: NewItem): AddResult {
  const d = db(), now = Date.now();
  const filename = cleanName(it.filename), sender = clip(it.sender, 200), subject = clip(it.subject, 200);
  const dedupe = keyed("mail-dedupe", `${userId}|${it.source}|${it.dedupeKey}`);
  return transaction(() => {
    if (d.prepare("SELECT 1 FROM mail_items WHERE user_id = ? AND dedupe = ?").get(userId, dedupe)) return "duplicate";
    const id = randomUUID();
    // A bill written in the email body is text, so its words are checked too, not only who sent it.
    const bodyText = /\.txt$/i.test(filename) ? it.bytes.subarray(0, 4000).toString("utf8") : "";
    if (looksMedical(sender, subject, filename, bodyText)) {
      d.prepare("INSERT INTO mail_items (id, user_id, source, status, dedupe, received_at, sender, subject, filename, size, note, sealed) VALUES (?, ?, ?, 'skipped', ?, ?, ?, ?, ?, 0, ?, NULL)")
        .run(id, userId, it.source, dedupe, now, "", "", "", "Looks like a medical bill, so it was not kept on the server. Add it from your device in the medical audit.");
      trimMarkers(d, userId);
      return "skipped_medical";
    }
    if (it.bytes.length > MAX_ITEM_BYTES) return "too_large";
    if (!sniff(filename, it.bytes)) return "refused";
    const total = d.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(size), 0) AS b FROM mail_items WHERE user_id = ? AND status = 'ready'").get(userId) as { n: number; b: number };
    if (total.n >= MAX_PENDING || total.b + it.bytes.length > MAX_PENDING_BYTES) return "full";
    d.prepare("INSERT INTO mail_items (id, user_id, source, status, dedupe, received_at, sender, subject, filename, size, note, sealed) VALUES (?, ?, ?, 'ready', ?, ?, ?, ?, ?, ?, '', ?)")
      .run(id, userId, it.source, dedupe, now, sender, subject, filename, it.bytes.length, seal(it.bytes.toString("base64"), `mail:${userId}:${id}`));
    return "added";
  });
}

/** Removes what has waited too long. */
let lastSweep = 0;
export function sweepInbox(force = false): void {
  const d = db(), now = Date.now();
  if (!force && now - lastSweep < 60_000) return;
  lastSweep = now;
  d.prepare("DELETE FROM mail_items WHERE note <> 'taken' AND received_at < ?").run(now - KEEP_DAYS * 86_400_000);
  d.prepare("DELETE FROM mail_items WHERE note = 'taken' AND received_at < ?").run(now - TOMBSTONE_DAYS * 86_400_000);
}

export function listItems(userId: string): ItemMeta[] {
  sweepInbox();
  return (db().prepare("SELECT id, source, status, received_at, sender, subject, filename, size, note FROM mail_items WHERE user_id = ? AND note <> 'taken' ORDER BY received_at DESC").all(userId) as Record<string, unknown>[])
    .map((r) => ({ id: String(r.id), source: r.source as ItemSource, status: r.status as ItemMeta["status"], receivedAt: Number(r.received_at), sender: String(r.sender), subject: String(r.subject), filename: String(r.filename), size: Number(r.size), note: String(r.note) }));
}

/** One bill's bytes as base64, only for its owner. */
export function readItem(userId: string, id: string): { filename: string; base64: string } | null {
  const r = db().prepare("SELECT filename, sealed FROM mail_items WHERE id = ? AND user_id = ? AND status = 'ready'").get(id, userId) as { filename: string; sealed: string | null } | undefined;
  const plain = r?.sealed ? open(r.sealed, `mail:${userId}:${id}`) : null;
  return r && plain ? { filename: r.filename, base64: plain } : null;
}

/** Deletes the content. Seen bills leave only a hash, so the same message is not offered again. */
export function removeItem(userId: string, id: string): boolean {
  return Number(db().prepare("UPDATE mail_items SET status = 'skipped', sealed = NULL, size = 0, sender = '', subject = '', filename = '', note = 'taken' WHERE id = ? AND user_id = ? AND note <> 'taken'").run(id, userId).changes) === 1;
}

/** A short message for the person, shown in the waiting list instead of a bill (for example Gmail's forwarding code). Holds no mail content. */
export function addNote(userId: string, dedupeKey: string, subject: string, note: string): void {
  const d = db();
  const dedupe = keyed("mail-dedupe", `${userId}|note|${dedupeKey}`);
  if (d.prepare("SELECT 1 FROM mail_items WHERE user_id = ? AND dedupe = ?").get(userId, dedupe)) return;
  d.prepare("INSERT INTO mail_items (id, user_id, source, status, dedupe, received_at, sender, subject, filename, size, note, sealed) VALUES (?, ?, 'forward', 'skipped', ?, ?, '', ?, '', 0, ?, NULL)")
    .run(randomUUID(), userId, dedupe, Date.now(), clip(subject, 200), clip(note, 300));
  trimMarkers(d, userId);
}
