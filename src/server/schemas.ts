import { z } from "zod";

/**
 * Every request body the login server accepts. All are strict: a field nobody asked for (role, isAdmin, tier, userId ...) is
 * refused, not silently dropped. Passwords are NFKC-normalised here, once, so length rules, the leak check and hashing all see
 * the same text. Over-long input is refused, never cut.
 */
export const MIN_PASSWORD = 12, MAX_PASSWORD = 128;
/** A password being checked against a stored one. No minimum: an older, shorter one must still be refused the ordinary way. */
const password = z.string().min(1).max(MAX_PASSWORD * 4).transform((s) => s.normalize("NFKC")).pipe(z.string().max(MAX_PASSWORD));
/** A new password: the length rules are worded by passwordProblem, so only an absurd size is stopped here. */
const newPassword = z.string().max(MAX_PASSWORD * 4).transform((s) => s.normalize("NFKC")).pipe(z.string().max(MAX_PASSWORD));
const email = z.string().min(1).max(254);
const code = z.string().min(1).max(40);
const linkToken = z.string().regex(/^[\w-]{20,64}$/);
/** A field people never see. Anything in it came from a bot. */
const website = z.literal("").optional();
const challengeToken = z.string().max(2048).optional();

const b64 = z.string().max(4096).regex(/^[\w-]*$/);
const transports = z.array(z.string().max(32)).max(8).optional();
const extensions = z.record(z.string(), z.unknown()).optional();
const attachment = z.string().max(32).nullish();
const credential = { id: b64, rawId: b64, type: z.literal("public-key"), clientExtensionResults: extensions.default({}), authenticatorAttachment: attachment };

export const schemas = {
  signup: z.strictObject({ email, name: z.string().trim().min(1).max(100), password: newPassword, website, challenge: challengeToken, setupCode: z.string().max(200).optional() }),
  login: z.strictObject({ email, password, website, challenge: challengeToken }),
  confirm: z.strictObject({ token: linkToken, password }),
  loginTotp: z.strictObject({ code }),
  empty: z.strictObject({}),
  reauth: z.strictObject({ password, code: code.optional() }),
  password: z.strictObject({ password }),
  changePassword: z.strictObject({ current: password, next: newPassword }),
  enableTotp: z.strictObject({ code }),
  forcedReset: z.strictObject({ next: newPassword }),
  forgot: z.strictObject({ email, website, challenge: challengeToken }),
  forgotConfirm: z.strictObject({ token: linkToken, next: newPassword }),
  passkeyRegister: z.strictObject({
    name: z.string().trim().min(1).max(60).optional(),
    response: z.strictObject({ ...credential, response: z.strictObject({ clientDataJSON: b64, attestationObject: b64, authenticatorData: b64.optional(), transports, publicKeyAlgorithm: z.number().int().optional(), publicKey: b64.optional() }) }),
  }),
  passkeyLogin: z.strictObject({
    response: z.strictObject({ ...credential, response: z.strictObject({ clientDataJSON: b64, authenticatorData: b64, signature: b64, userHandle: b64.nullish() }) }),
  }),
  passkeyRemove: z.strictObject({ id: z.string().min(1).max(1024) }),
};
