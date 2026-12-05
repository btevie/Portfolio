# Overbill

Know what changed, what looks wrong, and what you could be overpaying — before you pay.

```bash
npm install
npm run dev            # http://localhost:3000
npm test               # vitest: deterministic audit engine (unit tests: audit rules, security regressions, recovery metrics)
npx playwright install chromium && npm run test:e2e   # end-to-end tests (port 3100)
```
Design direction: `docs/DESIGN.md`. All data is fictional demo data stored in localStorage; reset it in Settings.

Integration boundaries: `src/lib/data/repository.ts` (swap localStorage for an API/DB) and `src/lib/extraction/types.ts` (file size/type limits and extraction method types).

## Security & privacy model (read before deploying)

Overbill is a **local-first demo**: there is no server, no real accounts and no database. "Sign up" and "Log in" set up or look up a **local profile** (name, email, optional picture) saved in this browser. The password is stored only as a salted PBKDF2 hash and is checked on the Log in screen (with a back-off after repeated failures), but it is a screen lock, not encryption: saved data stays readable in `localStorage` regardless. **The profile is not a security boundary.** Only the optional **Lock** feature in Settings (`src/lib/vault.ts`, passphrase or passkey) encrypts the data.

- **Nothing is uploaded.** Invoice data is never sent anywhere. File contents are never saved; CSV files are read in the browser. The one optional network use is **Sign in with Google**: only when `NEXT_PUBLIC_GOOGLE_CLIENT_ID` is set, signing in loads Google's script and may show the Google profile picture from Google. The CSP is widened for Google only in that case. The sign-in token is read in the browser, not verified by a server, and only fills in the local profile.
- **Extracted fields are stored unencrypted** in `localStorage` (`overbill:v1`). Anyone with access to the browser profile, an extension, or another script on the same origin can read or alter them. Stored data is validated on load (bad records are skipped and the user is told), but it is **not a trust boundary**: totals such as "recovered" are self-attested.
- **PDFs with a selectable text layer are parsed in the browser by pattern** (check the figures; layouts vary). Scanned PDFs and photos use on-device OCR and require the user to confirm the highlighted fields. A PDF that pdf.js cannot open (for example, encrypted or corrupt) is refused with a message; Overbill never substitutes made-up figures for a real file. CSV, saved email and pasted text remain available.
- **Backups and sample data:** restoring a backup shows what it holds and asks before replacing your data; saved and restored records are validated (no negative amounts, unique ids, at most 5000 invoices/recovery cases). `/demo` never replaces data you created: it asks first. Profile pictures are checked for pixel size from the file header before decoding.
- **Input limits:** 10 MB per file, 10 files, 500 line items, amounts up to 12 integer / 6 decimal digits, no negatives (credit notes unsupported), invisible/bidi characters stripped.
- **Headers** (`src/proxy.ts` and `next.config.ts`): `src/proxy.ts` sets a per-request nonce CSP: `script-src 'self' 'nonce-...' 'strict-dynamic' 'wasm-unsafe-eval'` (no `'unsafe-inline'` for scripts; `'unsafe-eval'` only in dev), `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`, `frame-ancestors 'none'`, and, in production, Trusted Types enforcement (`require-trusted-types-for 'script'` with `trusted-types default nextjs#bundler`). Styles keep `'unsafe-inline'` (style attributes cannot run code). Google origins are added only when `NEXT_PUBLIC_GOOGLE_CLIENT_ID` is set, and `connect-src` allows `localhost:11434`/`127.0.0.1:11434` only when `OVERBILL_LOCAL_AI=1` (always in dev). Responses are `Cache-Control: no-store`. `next.config.ts` adds HSTS (HTTPS only), `X-Frame-Options`, `nosniff`, `Referrer-Policy: no-referrer`, a restrictive `Permissions-Policy`, COOP/CORP, and a locked-down CSP for the `/sandbox/` parser frame.
- **Optional local AI reader (`/api/ai-audit`).** Text the normal parser cannot read can be sent to an Ollama model on the same computer. The route is on in development and, in production, only when `OVERBILL_LOCAL_AI=1`. It refuses unless `Host` is loopback, rejects non-loopback `X-Forwarded-*`/`Forwarded` headers, cross-site `Origin` and `Sec-Fetch-Site`, caps the body at 200 KB, and refuses medical or health-flavoured text (checked again server-side). Optionally set `OVERBILL_AI_TOKEN` to also require a matching `x-overbill-token` header. The Ollama URL is a fixed loopback constant and model output is schema-validated and stripped of markup and links.
- **Phone transfer** accepts only PNG, JPEG or WebP images up to 12 MB, verified by their first bytes rather than the declared type, at most 20 files per session.
- **Before adding a backend:** add authentication and per-user authorisation, server-side file validation, CSRF protection on mutations, and re-validate every number server-side. Client-side checks are not enough.
