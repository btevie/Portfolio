"use client";
import { useMemo } from "react";
import { pref } from "./prefs";

/**
 * "Your workspace": the small things a person shapes so Overbill feels like their own tool. The owl's mood and accent, a name for it, and the
 * wording they prefer when pushing back. Display and text only. It is kept in this browser beside the other preferences (never in a backup),
 * it never touches an amount, and phrases are cleaned before use so they cannot smuggle control or direction-changing characters into a letter.
 */
export const OWL_MOODS = [
  { id: "calm", label: "Calm", desc: "A slow, gentle bob", owl: "idle" },
  { id: "curious", label: "Curious", desc: "Tilts side to side, as if reading your bills", owl: "scan" },
  { id: "watchful", label: "Watchful", desc: "A small wobble, always on guard", owl: "alert" },
  { id: "cheerful", label: "Cheerful", desc: "A happy hop", owl: "win" },
] as const;
export type OwlMood = (typeof OWL_MOODS)[number]["id"];

export const ACCENTS = [
  { id: "lavender", label: "Lavender", swatch: "#f4a9c0" },
  { id: "blush", label: "Blush", swatch: "#f2a3b3" },
  { id: "mint", label: "Mint", swatch: "#8fd3b0" },
  { id: "butter", label: "Butter", swatch: "#f0d37a" },
] as const;
export type Accent = (typeof ACCENTS)[number]["id"];

export interface Workspace {
  mood: OwlMood;
  accent: Accent;
  /** What the person calls their owl. */
  owlName: string;
  /** One line after "Hello …" in a dispute message. */
  opener: string;
  /** One line before the sign-off. */
  closer: string;
  /** Replaces "Thank you,". */
  signoff: string;
}

export const LIMITS = { owlName: 24, opener: 200, closer: 200, signoff: 60 } as const;
export const DEFAULT_WORKSPACE: Workspace = { mood: "calm", accent: "lavender", owlName: "", opener: "", closer: "", signoff: "" };

/** One line of plain text: control characters, bidi overrides and zero-width characters are dropped, spaces are collapsed. */
export function cleanLine(raw: unknown, max: number): string {
  if (typeof raw !== "string") return "";
  return raw.replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁠-⁩﻿]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

const oneOf = <T extends string>(list: readonly { id: T }[], v: unknown, fallback: T): T => (list.find((x) => x.id === v)?.id ?? fallback);

export function parseWorkspace(raw: string): Workspace {
  let p: Record<string, unknown> = {};
  try { const j: unknown = JSON.parse(raw || "{}"); if (j && typeof j === "object" && !Array.isArray(j)) p = j as Record<string, unknown>; } catch { /* use the defaults */ }
  return {
    mood: oneOf(OWL_MOODS, p.mood, "calm"),
    accent: oneOf(ACCENTS, p.accent, "lavender"),
    owlName: cleanLine(p.owlName, LIMITS.owlName),
    opener: cleanLine(p.opener, LIMITS.opener),
    closer: cleanLine(p.closer, LIMITS.closer),
    signoff: cleanLine(p.signoff, LIMITS.signoff).replace(/[,.]+$/, ""),
  };
}

const apply = (raw: string) => {
  const a = parseWorkspace(raw).accent;
  if (a === "lavender") delete document.documentElement.dataset.accent; else document.documentElement.dataset.accent = a;
};
const store = pref("overbill:workspace", apply);

export const getWorkspace = (): Workspace => parseWorkspace(store.get());
export function useWorkspace(): Workspace { const raw = store.use(); return useMemo(() => parseWorkspace(raw), [raw]); }
export function saveWorkspace(patch: Partial<Workspace>): Workspace {
  const next = parseWorkspace(JSON.stringify({ ...getWorkspace(), ...patch }));
  const isDefault = JSON.stringify(next) === JSON.stringify(DEFAULT_WORKSPACE);
  store.set(isDefault ? "" : JSON.stringify(next));
  return next;
}
export const forgetWorkspace = () => store.set("");
/** True once the person has set anything, so copy can say "yours" only when it is. */
export const isPersonalised = (w: Workspace) => JSON.stringify(w) !== JSON.stringify(DEFAULT_WORKSPACE);
export const owlAnimation = (m: OwlMood) => OWL_MOODS.find((x) => x.id === m)!.owl;

/**
 * Puts the person's saved phrasing into a drafted dispute message. Only drafts that open with the standard greeting are touched, and each phrase
 * is added as its own line, so every figure, date and citation in the draft stays exactly as the engine wrote it.
 */
export function applyPhrases(message: string, w: Pick<Workspace, "opener" | "closer" | "signoff">): string {
  if (!w.opener && !w.closer && !w.signoff) return message;
  const lines = message.split("\n");
  const hello = lines.findIndex((l) => /^Hello .* team,$/.test(l));
  if (hello < 0) return message;
  const signIdx = lines.lastIndexOf("Thank you,");
  const out = [...lines];
  if (signIdx > hello) {
    if (w.signoff) out[signIdx] = `${w.signoff},`;
    if (w.closer) out.splice(signIdx, 0, w.closer, "");
  }
  if (w.opener) out.splice(hello + 1, 0, "", w.opener);
  return out.join("\n");
}
