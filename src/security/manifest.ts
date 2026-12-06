import { getSubtle } from "../lib/crypto-guard";
import { timingSafeEqualStrings } from "../lib/crypto/constant-time";

/**
 * A SHA-256 integrity manifest for an export. It lists every file with its hash and size, and carries one hash over the list itself,
 * so a changed, removed or added file is caught on re-import. It is tamper-EVIDENT, not tamper-PROOF: nobody holds a secret, so it
 * shows the files were not edited after export but does not prove who produced them.
 */
export const MANIFEST_VERSION = 1;
export interface ManifestFile { name: string; sha256: string; bytes: number }
export interface BundleManifest { kind: "overbill-export-manifest"; version: number; createdAt: string; app: "Overbill"; files: ManifestFile[]; bundleSha256: string; note: string }

const enc = (s: string) => new TextEncoder().encode(s);
export async function sha256(data: string | Uint8Array): Promise<string> {
  const bytes = typeof data === "string" ? enc(data) : data;
  const buf = await getSubtle().digest("SHA-256", bytes as BufferSource);
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
/** The hash over the file list: names sorted, so the order files were given in does not matter. */
async function listHash(files: ManifestFile[]): Promise<string> {
  return sha256([...files].sort((a, b) => a.name.localeCompare(b.name)).map((f) => `${f.sha256}  ${f.bytes}  ${f.name}`).join("\n"));
}

export async function buildBundleManifest(files: { name: string; content: string | Uint8Array }[], now = new Date()): Promise<BundleManifest> {
  const list: ManifestFile[] = [];
  for (const f of files) list.push({ name: f.name, sha256: await sha256(f.content), bytes: typeof f.content === "string" ? enc(f.content).length : f.content.length });
  return { kind: "overbill-export-manifest", version: MANIFEST_VERSION, createdAt: now.toISOString(), app: "Overbill", files: list, bundleSha256: await listHash(list), note: "The hashes show these files were not edited after export. They do not prove who produced them." };
}

export type VerifyResult = { ok: true; checked: number } | { ok: false; problems: string[] };
const hex = (s: unknown): s is string => typeof s === "string" && /^[0-9a-f]{64}$/.test(s);

/** Checks files against a manifest: every listed file present and unchanged, nothing extra, and the list itself untouched. */
export async function verifyBundle(files: { name: string; content: string | Uint8Array }[], manifestJson: string): Promise<VerifyResult> {
  let m: Partial<BundleManifest>;
  try { m = JSON.parse(manifestJson) as Partial<BundleManifest>; } catch { return { ok: false, problems: ["The manifest is not readable."] }; }
  if (m.kind !== "overbill-export-manifest" || !Array.isArray(m.files) || !hex(m.bundleSha256)) return { ok: false, problems: ["This is not an Overbill export manifest."] };
  const listed = m.files as ManifestFile[];
  if (!listed.every((f) => typeof f?.name === "string" && hex(f.sha256) && Number.isInteger(f.bytes))) return { ok: false, problems: ["The manifest is damaged."] };
  const problems: string[] = [];
  if (!timingSafeEqualStrings(await listHash(listed), m.bundleSha256)) problems.push("The manifest itself was changed.");
  const have = new Map(files.map((f) => [f.name, f]));
  for (const l of listed) {
    const f = have.get(l.name);
    if (!f) { problems.push(`${l.name}: missing.`); continue; }
    if (!timingSafeEqualStrings(await sha256(f.content), l.sha256)) problems.push(`${l.name}: changed after export.`);
  }
  for (const name of have.keys()) if (!listed.some((l) => l.name === name)) problems.push(`${name}: not in the manifest.`);
  return problems.length ? { ok: false, problems } : { ok: true, checked: listed.length };
}
