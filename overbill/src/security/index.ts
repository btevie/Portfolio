/** One place for the app's security primitives. Each is implemented where it is used; this only gathers them. */
export { KeyStore, deriveAesKey } from "../lib/crypto/key-store";
export { encryptBackup, decryptBackup, passphraseProblem } from "../lib/vault";
export { appendEntry, verifyEntries, GENESIS } from "../lib/tamper-log";
export { appendWorkpaper, verifyWorkpaper } from "../lib/ap/workpaper";
export { checkPayeeDrift, driftScan, isDriftHeld } from "../lib/ap/payee-drift";
export { analyzeLink, guardLinks, extractAnchors, lookalikeOf, registrable } from "./link-guard";
export { redactForShare, maskIban, privacyModeOn } from "./share-redact";
export { parseXml } from "../lib/audit/domains/xml";
export { parseEml } from "../lib/extraction/eml";
