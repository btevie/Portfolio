/**
 * Turns whatever was pasted or autofilled into the code the server expects. Authenticator apps show "123 456", Messages shows
 * "Your code is 123456", some keyboards add a non-breaking space or a dash. A recovery code (xxxxx-xxxxx) is left as typed.
 */
export function cleanOtp(raw: string): string {
  const s = raw.normalize("NFKC").replace(/[\u200B-\u200D\uFEFF]/g, "").trim();
  const digitsOnly = s.replace(/[\s\-.]/g, "");
  if (/^\d{6}$/.test(digitsOnly)) return digitsOnly; // "123 456", "123-456", "123456"
  const inText = s.match(/(?:^|\D)(\d{3}[\s-]?\d{3})(?:\D|$)/); // "Your code is 123 456."
  if (inText && !/^[a-z0-9]{5}-[a-z0-9]{5}$/i.test(s)) return inText[1].replace(/[\s-]/g, "");
  return s.toLowerCase().replace(/\s+/g, ""); // recovery codes are lower-case, no spaces
}

/** True when the cleaned value is complete enough to send: six digits, or a ten-character recovery code. */
export const otpLooksComplete = (code: string): boolean => /^\d{6}$/.test(code) || /^[a-z0-9]{5}-[a-z0-9]{5}$/.test(code);
