import { useSyncExternalStore } from "react";

/** Native share sheet (Mail, WhatsApp, Files, iCloud Drive). Only present on browsers that have it, mostly phones. */
export const canShareText = (): boolean => typeof navigator !== "undefined" && typeof navigator.share === "function";

export function canShareFile(file: File): boolean {
  try { return canShareText() && typeof navigator.canShare === "function" && navigator.canShare({ files: [file] }); } catch { return false; }
}

export type ShareResult = "shared" | "cancelled" | "unsupported" | "failed";

async function run(data: ShareData): Promise<ShareResult> {
  try { await navigator.share(data); return "shared"; }
  catch (e) { return e instanceof DOMException && e.name === "AbortError" ? "cancelled" : "failed"; }
}

/** Opens the share sheet with a message. "cancelled" means the person closed it, so nothing was sent. */
export async function shareText(title: string, text: string): Promise<ShareResult> {
  return canShareText() ? run({ title, text }) : "unsupported";
}

/** Opens the share sheet with a file, so it can be saved to Files, iCloud Drive or Google Drive. */
export async function shareFile(file: File, title: string): Promise<ShareResult> {
  return canShareFile(file) ? run({ files: [file], title }) : "unsupported";
}

const noSubscribe = () => () => {};
/** Whether the share sheet exists, safe for server rendering: false until the browser has been read, so markup never mismatches. */
export const useCanShare = (): boolean => useSyncExternalStore(noSubscribe, canShareText, () => false);
