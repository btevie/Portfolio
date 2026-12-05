#!/usr/bin/env node
// Signs a licence key. Usage: node scripts/make-license.mjs <pro|practice> [--name "Jane"] [--days 365]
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
const days = Number(opt("days"));
const payload = { v: 1, plan, id: randomBytes(6).toString("hex"), issued: new Date().toISOString().slice(0, 10), ...(opt("name") ? { name: opt("name") } : {}), ...(days > 0 ? { exp: new Date(Date.now() + days * 864e5).toISOString().slice(0, 10) } : {}) };
const body = Buffer.from(JSON.stringify(payload));
console.log(`OB1.${body.toString("base64url")}.${sign(null, body, priv).toString("base64url")}`);
