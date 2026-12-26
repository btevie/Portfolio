/**
 * For whoever runs the server, when someone cannot get back in (forgotten password with no mail set up, or a lost
 * authenticator and recovery codes). Needs shell access to the server and its settings, which already give full control.
 *
 *   npx tsx scripts/recover-account.mts someone@example.com               prints a one-hour password-reset link
 *   npx tsx scripts/recover-account.mts someone@example.com --remove-2fa  also removes two-step, passkeys and Google links
 */
import { existsSync } from "node:fs";

for (const file of [".env.local", ".env"]) if (existsSync(file)) process.loadEnvFile(file);

const [email, flag] = process.argv.slice(2);
if (!email || (flag !== undefined && flag !== "--remove-2fa")) { console.error("Usage: npx tsx scripts/recover-account.mts <email> [--remove-2fa]"); process.exit(2); }
if (!process.env.OVERBILL_AUTH_SECRET) { console.error("Set OVERBILL_AUTH_SECRET to the same value the server uses."); process.exit(2); }
const { recoverAccount } = await import("../src/server/recover"); // after the settings are loaded
const link = recoverAccount(email, flag === "--remove-2fa");
if (!link) { console.error("No account with that address."); process.exit(1); }
console.log(`Every session was signed out. Give this one-hour link to the account holder:\n${link}`);
