/** Original documents, held in memory for this tab only. Never written to storage; a reload forgets them. */
const files = new Map<string, File>();
export const keepForSession = (invoiceId: string, file: File) => { files.set(invoiceId, file); };
export const sessionFile = (invoiceId: string) => files.get(invoiceId);
