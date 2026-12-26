/** Shape and matching of the operator's vendor directory. The list itself lives in a file on the server that is not committed. */
import { z } from "zod";
import { normalizeVendor } from "./audit/normalize";

const https = z.string().url().startsWith("https://").max(500);
export const DirectoryEntry = z.strictObject({
  name: z.string().min(2).max(200),
  aliases: z.array(z.string().min(2).max(200)).max(20).optional(),
  disputeEmail: z.string().email().max(200).optional(),
  cancelUrl: https.optional(),
  note: z.string().max(500).optional(),
  /** Where the operator read it, and the day they last checked. Both are required: an unsourced address is not shown. */
  sourceUrl: https,
  lastChecked: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});
export type DirectoryEntry = z.infer<typeof DirectoryEntry>;

/** Entries that fail the shape are dropped one by one, so one typo does not hide the rest. */
export const parseDirectory = (raw: unknown): DirectoryEntry[] =>
  Array.isArray(raw) ? raw.flatMap((x) => { const r = DirectoryEntry.safeParse(x); return r.success ? [r.data] : []; }) : [];

/** Whole-name match only: a near miss could send a dispute to the wrong company. */
export function findVendor(entries: DirectoryEntry[], name: string): DirectoryEntry | null {
  const want = normalizeVendor(name);
  return want ? entries.find((e) => [e.name, ...(e.aliases ?? [])].some((n) => normalizeVendor(n) === want)) ?? null : null;
}
