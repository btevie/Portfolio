/** Original documents, held in memory for this tab only. Never written to storage; a reload forgets them. */
const files = new Map<string, File>();
const listeners = new Set<() => void>();
export const keepForSession = (invoiceId: string, file: File) => { files.set(invoiceId, file); listeners.forEach((l) => l()); };
export const sessionFile = (invoiceId: string) => files.get(invoiceId);
export const onSessionFile = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
export const isViewable = (name: string) => /\.(pdf|png|jpe?g|webp)$/i.test(name);
