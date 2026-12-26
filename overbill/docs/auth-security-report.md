# Login server: security report, 2026-12-14

Line numbers are from the code as it stood about 14:28, before the fixes (that of 14:36 is in `~/overbill-before-auth-takeover-2026-12-14.tgz`).

## Flaws found and fixed

| Flaw | Where | Impact | Fix |
|---|---|---|---|
| 40 parallel wrong passwords were all checked | `api/auth/[action]/route.ts`, login | Guess limit bypassed (fixed by a parallel session) | Count before any await (`server/login.ts`) |
| 2FA could be set up with only a session | route.ts, totp-setup | A borrowed session could lock the owner out (fixed by a parallel session) | Password and recent proof required |
| A login overlapping a password change kept an old-password session | `server/login.ts:45-55`, route.ts:229-231 | Old password stays useful | `session_version`, re-read before the session is made, database trigger |
| Full-width spelling of a leaked password passed the leak check | `server/breach.ts:10`, `password.ts:19` | Leaked passwords accepted | NFKC once, before every rule |
| Extra fields such as `role` accepted | route.ts:31-36 | Spec breach; no privilege gain | Strict schemas, 400 |
| Origin check compared host only | `server/http.ts:49` | `http` accepted for an `https` app | Exact origin match |
| A generated secret file stood in for a missing secret | `server/secrets.ts:21-23` | Fallback secret | `OVERBILL_AUTH_SECRET` required and checked for strength |
| Audit rows deleted after 90 days, few fields | `server/auth.ts:51` | Weak trail | Append-only `security_audit_logs`, rows removable only after 90 days |
| Signed-out pages could be refused their own `tt-init.js` | `proxy.ts` | Trusted Types errors | Public files are not turned away |

## Added
Passkeys, step-up (10 minutes), log out all devices, forgot password, sliding-window limits with growing lockouts, global spike limits, optional Turnstile, network-change detection, single-use tokens spent in one statement, secret rotation.

## Limits that remain
- Five failed guesses lock an account for new browsers, so a stranger can lock the owner out for a while (a known browser or a passkey still works).
- A leaked password on an account without 2FA is replaced by whoever signs in with it.
- No ASN detection, change-of-email feature, or Redis (SQLite is the store).
- Argon2id is Node's built-in, not `@node-rs/argon2`. The code step is `/api/auth/login-totp`.
- The app has no server billing records, so cross-user billing access and refund step-up have nothing to guard.

## Tests
`src/server/auth-adversarial.test.ts` and the other `src/server/auth*.test.ts` files.
