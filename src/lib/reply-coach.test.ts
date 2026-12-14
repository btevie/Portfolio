import { describe, expect, it } from "vitest";
import { readReply } from "./reply-coach";
import type { RecoveryRecord } from "./types";
const r = { id: "r", vendorId: "v", vendorName: "Ziggo", title: "Admin fee", amount: "11.50", currency: "EUR", status: "disputed", notes: "", createdAt: "2026-01-01", updatedAt: "2026-01-01" } as RecoveryRecord;
describe("reply coach", () => {
  it.each([
    ["We hebben het bedrag gecrediteerd en teruggestort.", "refund"],
    ["We can only refund part of it, partially.", "partial"],
    ["Uw klacht is ongegrond, conform de voorwaarden.", "rejected"],
    ["Please provide your customer number.", "info_request"],
    ["Uw bericht is in behandeling, binnen 5 werkdagen reactie.", "stalling"],
    ["ok", "unclear"],
  ])("%s -> %s", (t, k) => expect(readReply(t, r).kind).toBe(k));
  it("does not read 'cannot refund' as agreement", () => expect(readReply("We cannot refund this charge.", r).kind).not.toBe("refund"));
});
