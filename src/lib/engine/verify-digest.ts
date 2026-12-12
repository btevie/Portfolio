/**
 * A content-addressed record of one cent-level verification. The digest is SHA-256 over canonical JSON (RFC 8785 style), so it depends on
 * the content only: key order, run order and the clock do not change it. Each part is hashed on its own, then the parts are hashed together,
 * so a changed record says WHICH part changed, and a replay that gives a different digest points at the part that moved.
 *   bill      the bill's own figures as read (the same payload the integrity seal covers)
 *   lines     every line's proof: quantity × price, stated, difference
 *   total     the total proof: expected, stated and every named cause of the gap
 *   residuals the four-way residuals and their verdict
 * It shows a record was not edited and a check reproduces; it does not say who made it.
 */
import { canonicalize } from "../canonical-json";
import { invoicePayload } from "../invoice-integrity";
import { sha256Hex } from "../state-ledger";
import type { Invoice } from "../types";
import { proveLine } from "./line-math";
import { fourWay } from "./residuals";
import { totalProof } from "./total-proof";

export const DIGEST_VERSION = 1;
export type DigestPart = "bill" | "lines" | "total" | "residuals";
export interface VerificationDigest { version: typeof DIGEST_VERSION; parts: Record<DigestPart, string>; root: string }

const h = (v: unknown) => sha256Hex(canonicalize(JSON.parse(JSON.stringify(v ?? null))));
const rootOf = (parts: Record<DigestPart, string>) => sha256Hex(canonicalize({ version: DIGEST_VERSION, parts }));

export function verificationDigest(inv: Invoice): VerificationDigest {
  const parts: Record<DigestPart, string> = {
    bill: h(invoicePayload(inv)),
    lines: h(inv.lineItems.map((l) => proveLine(l, inv.currency))),
    total: h(totalProof(inv)),
    residuals: h(fourWay(inv)),
  };
  return { version: DIGEST_VERSION, parts, root: rootOf(parts) };
}

export interface DigestCheck { intact: boolean; reproduced: boolean; /** Parts whose stored hash differs from a fresh run. */ changed: DigestPart[] }

/** `intact`: the record's own root still matches its parts (nobody edited the record). `reproduced`: running the checks again on `inv` gives the same record. */
export function checkDigest(inv: Invoice, stored: VerificationDigest): DigestCheck {
  const fresh = verificationDigest(inv), keys = Object.keys(fresh.parts) as DigestPart[];
  const sane = stored?.version === DIGEST_VERSION && keys.every((k) => typeof stored.parts?.[k] === "string");
  const changed = sane ? keys.filter((k) => stored.parts[k] !== fresh.parts[k]) : keys;
  return { intact: sane && rootOf(stored.parts) === stored.root, reproduced: sane && changed.length === 0 && stored.root === fresh.root, changed };
}
