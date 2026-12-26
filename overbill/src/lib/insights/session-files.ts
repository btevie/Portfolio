import { subscribeLock, vaultEnabled, isUnlocked } from "../data/vault-session";

/** Original documents, held in memory for this tab only. Never written to storage; a reload or closing the lock forgets them. */
const files = new Map<string, File>();
const MAX = 20;
export const keepForSession = (invoiceId: string, file: File) => {
  files.delete(invoiceId);
  files.set(invoiceId, file);
  while (files.size > MAX) files.delete(files.keys().next().value!);
};
export const sessionFile = (invoiceId: string) => files.get(invoiceId);
export const forgetSessionFiles = () => files.clear();
subscribeLock(() => { if (vaultEnabled() && !isUnlocked()) files.clear(); });
