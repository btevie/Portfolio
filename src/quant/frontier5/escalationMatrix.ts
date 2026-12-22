/**
 * Level 15. Which way of disputing is worth the trouble: expected money back, less what the attempt costs you. The odds and times
 * are stated assumptions, not measurements, and the caller can replace them. Exact integer cents; rates in basis points.
 */
export type ChannelId = "chat" | "retention" | "notice";
export interface Channel { id: ChannelId; label: string; successBps: number; recoveryBps: number; minutes: number; outOfPocketCents: number }

export const ASSUMED_CHANNELS: Channel[] = [
  { id: "chat", label: "Support chat", successBps: 4000, recoveryBps: 8000, minutes: 20, outOfPocketCents: 0 },
  { id: "retention", label: "Retention team", successBps: 5500, recoveryBps: 7000, minutes: 35, outOfPocketCents: 0 },
  { id: "notice", label: "Formal written notice", successBps: 6500, recoveryBps: 10000, minutes: 60, outOfPocketCents: 150 },
];
export const ASSUMED_HOUR_CENTS = 1500;

export interface Ranked extends Channel { expectedCents: number; frictionCents: number; netCents: number }

const half = (n: bigint, d: bigint) => (n + d / BigInt(2)) / d;

export function rankChannels(claimCents: number, channels: Channel[] = ASSUMED_CHANNELS, hourCents = ASSUMED_HOUR_CENTS): Ranked[] {
  if (!Number.isSafeInteger(claimCents) || claimCents <= 0 || !Number.isSafeInteger(hourCents) || hourCents < 0) return [];
  const bps = (v: number) => BigInt(Math.min(10_000, Math.max(0, Math.round(v))));
  return channels.map((c) => {
    const expectedCents = Number(half(BigInt(claimCents) * bps(c.successBps) * bps(c.recoveryBps), BigInt(100_000_000)));
    const frictionCents = c.outOfPocketCents + Number(half(BigInt(c.minutes) * BigInt(hourCents), BigInt(60)));
    return { ...c, expectedCents, frictionCents, netCents: expectedCents - frictionCents };
  }).sort((a, b) => b.netCents - a.netCents || a.frictionCents - b.frictionCents || a.id.localeCompare(b.id));
}
