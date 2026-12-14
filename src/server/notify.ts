import { sendMail } from "./mail";

const NOTICES = {
  password: "The password on your Overbill account was changed.",
  totpOn: "Two-step sign-in was turned on for your Overbill account.",
  totpOff: "Two-step sign-in was turned off for your Overbill account.",
  recovery: "A recovery code was used on your Overbill account.",
  newDevice: "Your Overbill account was signed in to from a browser we have not seen before.",
  linked: "A Google sign-in was linked to your Overbill account.",
  unlinked: "A Google sign-in was removed from your Overbill account.",
  emailAsked: "Someone signed in to your Overbill account asked to change its email address.",
  emailChanged: "The email address on your Overbill account was changed. This address no longer signs in.",
} as const;
export type Notice = keyof typeof NOTICES;

/** Tells the account holder about a change, on the address they had when it was made. Needs OVERBILL_MAIL_WEBHOOK; not awaited. */
export function notify(email: string, notice: Notice): void {
  void sendMail(email, "Overbill security notice", `${NOTICES[notice]}\n\nIf this was not you, change your password now and check two-step sign-in.`);
}
