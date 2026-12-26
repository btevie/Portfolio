import { createSeedState } from "./data/seed";
import { newId } from "./ids";
import { sha256Sync } from "./tamper-log";

/**
 * Stand-ins for the person's own words in an address. Each is a digest keyed with a random value made in this browser, so it
 * holds no words and a guess cannot be checked against it, yet it stays the same across reloads. Nothing here touches saved bills.
 */
const KEY = "overbill:ref-salt";
let memory = ""; // used when storage is blocked: links then last until the page is reloaded

/** Empty on the server, so anything resolved from it has to wait until after hydration. */
export function refSalt(): string {
  if (typeof window === "undefined") return "";
  try {
    let salt = window.localStorage.getItem(KEY);
    if (!salt) window.localStorage.setItem(KEY, (salt = memory || newId()));
    return (memory = salt);
  } catch {
    return (memory ||= newId());
  }
}

export const privateRef = (text: string): string => sha256Sync(`${refSalt()}|${text}`).slice(0, 16);

// The sample book is fictional and is what the server renders, so its refs must not depend on this browser.
let seeded: Set<string> | undefined;
const isSample = (invoiceId: string) => (seeded ??= new Set(createSeedState().invoices.map((i) => i.id))).has(invoiceId);

/** A finding id starts with its bill's id and can hold words from the bill (a fee's name). */
export const findingRef = (findingId: string): string =>
  isSample(findingId.split(":")[0]) ? sha256Sync(findingId).slice(0, 16) : privateRef(findingId);

export const findingHref = (invoiceId: string, findingId: string): string => `/invoices/${invoiceId}?finding=${findingRef(findingId)}`;

/** True for the ref of this finding, and for the two forms links used before: the plain id and its unkeyed digest. */
export const isFindingRef = (requested: string, findingId: string): boolean =>
  requested === findingRef(findingId) || requested === findingId || requested === sha256Sync(findingId).slice(0, 16);

// Vendors added before ids stopped carrying the name: `v-<name>-<time>-<random>`. They keep that id in saved data.
const NAMED = /^v-.+-[0-9a-z]+-[0-9a-f]{6}$/;
export const vendorAddress = (vendorId: string): string => (NAMED.test(vendorId) ? `n-${privateRef(vendorId)}` : vendorId);
export const vendorHref = (vendorId: string): string => `/vendors/${vendorAddress(vendorId)}`;
/** The saved vendor id an address points at. Old addresses that hold the id itself still work. */
export const vendorFromAddress = (param: string, vendors: readonly { id: string }[]): string =>
  vendors.find((v) => v.id === param || vendorAddress(v.id) === param)?.id ?? "";

export const tagRef = (tag: string): string => privateRef(`tag|${tag.toLowerCase()}`);
export const categoryRef = (category: string): string => privateRef(`cat|${category.toLowerCase()}`);
