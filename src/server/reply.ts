import { NextRequest } from "next/server";
import { knownDevice, setDeviceCookie, setSessionCookie } from "./auth";
import { fail, json } from "./http";
import { userById, type LoginOutcome, type UserRow } from "./login";
import { notify } from "./notify";

export const BAD_LOGIN = "Email or password is incorrect.";

export const publicUser = (u: { email: string; name: string; totpEnabled?: boolean; totp_enabled?: number }) => ({ email: u.email, name: u.name, totpEnabled: u.totpEnabled ?? u.totp_enabled === 1 });

/** Mails the owner when a sign-in comes from a browser without a genuine device mark for this account. */
export function noteNewDevice(req: NextRequest, u: UserRow) { if (!knownDevice(req, u)) notify(u.email, "newDevice"); }

/** The one place a sign-in result becomes a reply. */
export function reply(o: LoginOutcome): Response {
  switch (o.kind) {
    case "AUTHENTICATED": {
      const u = userById(o.userId)!;
      return setDeviceCookie(setSessionCookie(json({ ok: true, stage: "full", user: publicUser(u) }), o.token, o.maxAge), u);
    }
    case "MFA_REQUIRED": return setSessionCookie(json({ ok: true, stage: "mfa" }), o.token, o.maxAge);
    case "PASSWORD_COMPROMISED_RESET_REQUIRED": return setSessionCookie(json({ ok: true, stage: "reset" }), o.token, o.maxAge);
    case "DENIED": return o.code === "RATE_LIMITED" ? fail(429, "Too many attempts. Try again in a few minutes.") : fail(401, BAD_LOGIN);
    default: { const never: never = o; return never; }
  }
}
