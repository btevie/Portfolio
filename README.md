# Overbill

Know what changed, what looks wrong, and what you could be overpaying — before you pay.

```bash
npm install
npm run dev            # http://localhost:3000
npm test               # vitest: deterministic audit engine (unit tests: audit rules, security regressions, recovery metrics)
npx playwright install chromium && npm run test:e2e   # end-to-end tests (port 3100)
```
Design direction: `docs/DESIGN.md`. A fresh browser shows fictional sample bills. Bills you add are stored in this browser (localStorage, moving to IndexedDB when they outgrow it).

`.npmrc` sets `ignore-scripts=true`, so `predev` / `prebuild` do not run: run `npm run build:sandbox` by hand after a fresh install or a parser change.

Integration boundaries: `src/lib/data/repository.ts` (swap localStorage for an API/DB) and `src/lib/extraction/types.ts` (file size/type limits and extraction method types).

## Security & privacy model (read before deploying)

Overbill is **local-first**: bill data is kept in the browser. Whether it is encrypted depends on how you use it:

| How it is used | Where bills live | Encrypted at rest? |
|---|---|---|
| No sign-up | This browser | No, unless you turn on the Lock in Settings |
| Sign up with a password (local profile) | This browser | Yes: password sign-up turns the Lock on |
| Sign in with Google (local profile) | This browser | No, unless you turn on the Lock |
| Server accounts (`OVERBILL_SERVER_AUTH`) | This browser; the server holds the account only | Only with the Lock on |

A local profile is **not a server-side security boundary**. There is no password recovery for the Lock.

- **Dispute packs are built on the server** (`/api/pro/dispute-pack`), which checks the licence when `NEXT_PUBLIC_PAYWALL=1`. It receives what is printed on the pack and saves nothing. Medical bills are never sent: their pack is built in the browser. File contents are never saved; CSV files are read in the browser. Choosing a password at sign-up checks it against known leaks: the first 5 characters of its SHA-1 go through this app to Have I Been Pwned (never the password). The one optional network use beyond that is **Sign in with Google**: only when `NEXT_PUBLIC_GOOGLE_CLIENT_ID` is set, signing in loads Google's script and may show the Google profile picture from Google. The CSP is widened for Google only in that case. The sign-in token is read in the browser, not verified by a server, and only fills in the local profile.
- **Without the Lock, extracted fields are stored unencrypted** (`overbill:v1`). Anyone with access to the browser profile, an extension, or another script on the same origin can read or alter them. Stored data is validated on load (bad records are skipped and the user is told), but it is **not a trust boundary**: totals such as "recovered" are self-attested.
- **PDFs with a selectable text layer are parsed in the browser by pattern** (check the figures; layouts vary). Scanned PDFs and photos use on-device OCR and require the user to confirm the highlighted fields. A PDF that pdf.js cannot open (for example, encrypted or corrupt) is refused with a message; Overbill never substitutes made-up figures for a real file. CSV, saved email and pasted text remain available.
- **Backups and sample data:** restoring a backup shows what it holds and asks before replacing your data; saved and restored records are validated (no negative amounts, unique ids, at most 5000 invoices/recovery cases). `/demo` never replaces data you created: it asks first. Profile pictures are checked for pixel size from the file header before decoding.
- **Input limits:** 10 MB per file, 10 files, 500 line items, amounts up to 12 integer / 6 decimal digits, no negatives (credit notes unsupported), invisible/bidi characters stripped.
- **Headers** (`src/proxy.ts` and `next.config.ts`): `src/proxy.ts` sets a per-request nonce CSP: `script-src 'self' 'nonce-...' 'strict-dynamic' 'wasm-unsafe-eval'` (no `'unsafe-inline'` for scripts; `'unsafe-eval'` only in dev), `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`, `frame-ancestors 'none'`, and, in production, Trusted Types enforcement (`require-trusted-types-for 'script'` with `trusted-types default nextjs#bundler`). Styles keep `'unsafe-inline'` (style attributes cannot run code). Google origins are added only when `NEXT_PUBLIC_GOOGLE_CLIENT_ID` is set, and `connect-src` allows `localhost:11434`/`127.0.0.1:11434` only when `OVERBILL_LOCAL_AI=1` (always in dev). Responses are `Cache-Control: no-store`. `next.config.ts` adds HSTS (HTTPS only), `X-Frame-Options`, `nosniff`, `Referrer-Policy: no-referrer`, a restrictive `Permissions-Policy`, COOP/CORP, and a locked-down CSP for the `/sandbox/` parser frame.
- **Optional local AI reader (`/api/ai-audit`).** After the on-device reader has read the figures, an Ollama model on the same computer may reword line descriptions and propose agreed rates or a renewal date (you confirm each one). It never reads, computes or changes an amount. The route is on in development and, in production, only when `OVERBILL_LOCAL_AI=1`. It refuses unless `Host` is loopback, rejects non-loopback `X-Forwarded-*`/`Forwarded` headers, cross-site `Origin` and `Sec-Fetch-Site`, caps the body at 200 KB, and refuses medical or health-flavoured text (checked again server-side). Optionally set `OVERBILL_AI_TOKEN` to also require a matching `x-overbill-token` header. The Ollama URL is a fixed loopback constant and model output is schema-validated and stripped of markup and links.
- **Phone transfer** accepts only PNG, JPEG or WebP images up to 12 MB, verified by their first bytes rather than the declared type, at most 20 files per session.
- **Before adding a backend:** add authentication and per-user authorisation, server-side file validation, CSRF protection on mutations, and re-validate every number server-side. Client-side checks are not enough.

## Bills by email (optional, needs `OVERBILL_SERVER_AUTH=1`)

Two ways for bills to reach the app without being uploaded by hand. Both land in a sealed waiting list on the server (14 days at most); the person pulls them onto their device from **Settings → Bills by email**, and the server copy is deleted. Bills that look medical are never stored: only a content-free note that one was skipped is kept (no sender, subject or file name).

**Forwarding address.** Set `OVERBILL_INBOX_DOMAIN` (a domain or subdomain whose mail goes to your inbound provider) and `OVERBILL_INBOUND_SECRET` (16+ characters). Point the provider's inbound webhook at `POST https://<your site>/api/inbox/inbound?key=<secret>` (or send the secret in an `x-inbound-key` header). The body is Postmark's inbound JSON, or `{to, from, subject, text, attachments: [{filename, contentBase64}]}`. Each account gets `bills-<token>@<domain>`; making a new one stops the old.

**Gmail scan.** Create a Google OAuth *web* client, add `https://<your site>/api/gmail/callback` as an authorised redirect, and set `NEXT_PUBLIC_GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` and `OVERBILL_PUBLIC_URL`. It uses the `gmail.readonly` scope, which Google classes as *restricted*: until the app passes Google's OAuth verification (and, for server-side storage, the annual security assessment) only up to 100 test users you list in the consent screen can connect, and they see an "unverified app" warning.
