/**
 * You lead with a demand; the vendor follows by paying or contesting. Paying beats contesting while demand ≤ q·claim + c_v,
 * where q is the vendor's belief that you would win. All money is integer cents; the constants are assumptions, not measured odds.
 */
import { ASSUMPTIONS } from "@/lib/quant/extreme/dispute-game";

export const GAME = { vendorCostCents: ASSUMPTIONS.vendorCostCents.formal, userCostCents: ASSUMPTIONS.effortCents.formal, priorValid: 0.5, winIfNoEvidence: ASSUMPTIONS.refutedProb, winIfFullEvidence: ASSUMPTIONS.confirmedProb } as const;
export interface Game { claimCents: number; sigma: number; vendorCostCents?: number; userCostCents?: number; priorValid?: number; winIfFullEvidence?: number }
export interface Equilibrium {
  demandCents: number; minCredibleCents: number; credible: boolean; disclose: boolean;
  disclosedCents: number; withheldCents: number;
  /** Persuasion with commitment: how often a "strong case" signal can be sent while it still justifies the full-claim demand. */
  persuasion: { threshold: number; sendProb: number; valueCents: number };
}

const clamp = (x: number) => Math.min(1, Math.max(0, Number.isFinite(x) ? x : 0));
export const winProb = (sigma: number, full: number = GAME.winIfFullEvidence) => GAME.winIfNoEvidence + (Math.max(GAME.winIfNoEvidence, clamp(full)) - GAME.winIfNoEvidence) * clamp(sigma);

export function solveStackelberg(g: Game): Equilibrium {
  const claim = Math.max(0, Math.round(g.claimCents)), cv = g.vendorCostCents ?? GAME.vendorCostCents, cu = g.userCostCents ?? GAME.userCostCents, prior = clamp(g.priorValid ?? GAME.priorValid);
  const q = winProb(g.sigma, g.winIfFullEvidence), threat = Math.round(q * claim - cu), minCredibleCents = Math.max(0, threat), credible = claim > 0 && threat > 0;
  // Without a credible threat to contest, the vendor's best reply to any demand is to pay nothing.
  // 0 means no settlement suits both: the vendor would pay less than contesting is worth to you.
  const offer = (belief: number) => { const most = Math.min(claim, Math.floor(belief * claim + cv)); return credible && most >= minCredibleCents ? most : 0; };
  const disclosedCents = offer(q);
  // Unravelling: a rational vendor reads silence as no better than the prior, or than your evidence if that is weaker.
  const withheldCents = offer(Math.min(q, winProb(prior, g.winIfFullEvidence)));
  const disclose = disclosedCents > withheldCents;
  const threshold = claim > 0 ? clamp((claim - cv) / claim) : 0;
  const sendProb = threshold <= 0 ? 1 : Math.min(1, q / threshold);
  return { demandCents: Math.max(disclosedCents, withheldCents), minCredibleCents, credible, disclose, disclosedCents, withheldCents, persuasion: { threshold, sendProb, valueCents: credible ? Math.round(claim * sendProb) : 0 } };
}
