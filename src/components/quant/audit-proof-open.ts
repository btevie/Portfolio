/** Kept apart from the panel itself, so opening it from the command palette does not load the panel's code on every page. */
export const OPEN_AUDIT_PROOF = "overbill-open-audit-proof";
export const openAuditProof = () => window.dispatchEvent(new Event(OPEN_AUDIT_PROOF));
