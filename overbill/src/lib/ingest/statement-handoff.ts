/** Carries a bank statement read in the upload flow to the payment check. Held in memory only: never saved, never sent. */
export interface HandedStatement { name: string; csv: string }
let pending: HandedStatement | null = null;
export const handOverStatement = (s: HandedStatement) => { pending = s; };
export const takeStatement = (): HandedStatement | null => { const p = pending; pending = null; return p; };
