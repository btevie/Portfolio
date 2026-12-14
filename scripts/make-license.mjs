#!/usr/bin/env node
// Signs a licence key. Usage: node scripts/make-license.mjs <pro|practice> [--name "Jane"] [--days 365]
// Practice is sold by the year, so its key expires after 365 days unless --days says otherwise. Pro is one-time and does not expire.
// Reads the private key from OVERBILL_LICENSE_KEY_FILE (default ~/.overbill-secrets/license-private.pem). Never commit that file.
import { createPrivateKey, randomBytes, sign } from "node:crypto";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";

const args = process.argv.slice(2);
const plan = args[0];
if (plan !== "pro" && plan !== "practice") { console.error("Usage: make-license.mjs <pro|practice> [--name X] [--days N]"); process.exit(1); }
const opt = (n) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : undefined; };
const file = process.env.OVERBILL_LICENSE_KEY_FILE ?? `${homedir()}/.overbill-secrets/license-private.pem`;
const priv = createPrivateKey(readFileSync(file));
const days = args.includes("--days") ? Number(opt("days")) : plan === "practice" ? 365 : 0;
// A mistyped --days must not quietly become a key that never expires.
if (args.includes("--days") && !(Number.isInteger(days) && days > 0 && days <= 3660)) { console.error("--days needs a whole number from 1 to 3660"); process.exit(1); }
const payload = { v: 1, plan, id: randomBytes(6).toString("hex"), issued: new Date().toISOString().slice(0, 10), ...(opt("name") ? { name: opt("name") } : {}), ...(days > 0 ? { exp: new Date(Date.now() + days * 864e5).toISOString().slice(0, 10) } : {}) };
const body = Buffer.from(JSON.stringify(payload));
console.log(`OB1.${body.toString("base64url")}.${sign(null, body, priv).toString("base64url")}`);
