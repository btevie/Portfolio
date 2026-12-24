/** Kept apart from the panel itself, so opening it from the command palette does not load the panel's code on every page. */
export const OPEN_AUDIT_PROOF = "overbill-open-audit-proof";
/** The panel may only mount after the ask (it sits in a section that is built when opened), so the ask stays good for a few seconds. */
let askedAt = 0;
export const openAuditProof = () => { askedAt = Date.now(); window.dispatchEvent(new Event(OPEN_AUDIT_PROOF)); };
export const auditProofAsked = () => Date.now() - askedAt < 4000;
