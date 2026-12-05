/**
 * Constant-time equality for secrets and digests. The loop never stops early and never branches on the data: every byte pair is
 * XORed into one accumulator, so how long the answer takes does not reveal how many leading bytes were right. Different lengths
 * are folded into the same accumulator (and the longer input is still walked) rather than returning at once.
 */
export function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  let diff = a.length ^ b.length;
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i++) diff |= (i < a.length ? a[i] : 0) ^ (i < b.length ? b[i] : 0);
  return diff === 0;
}

const enc = new TextEncoder();
export const timingSafeEqualStrings = (a: string, b: string): boolean => timingSafeEqual(enc.encode(a), enc.encode(b));
