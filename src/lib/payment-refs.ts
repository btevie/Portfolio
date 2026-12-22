/**
 * Structured payment references and bank-slip numbers carry check digits, so a mistyped or altered one can be caught before it is paid
 * (a wrong reference means the payment is not matched to the bill, or goes to the wrong one). Each scheme is checked only where it is
 * written in its own unmistakable shape, or after its own label, so ordinary numbers are never flagged. Pure and deterministic.
 *
 * Covered: ISO 11649 creditor reference "RF" (all SEPA countries), Belgian structured communication (OGM / VCS), Swiss QR-reference and ESR,
 * Finnish viitenumero, Swedish OCR, Norwegian KID, Danish FIK 71, Brazilian boleto (linha digitável) and Mexican CLABE.
 */
export type RefScheme = "rf" | "be-ogm" | "ch-qrr" | "fi-viite" | "se-ocr" | "no-kid" | "dk-fik" | "br-boleto" | "mx-clabe";
export interface RefHit { scheme: RefScheme; label: string; raw: string; valid: boolean; why: string }

const digits = (s: string) => s.replace(/\D/g, "");

/** Mod 97 of a long digit string without big numbers. */
function mod97(s: string): number { let r = 0; for (const c of s) r = (r * 10 + (+c)) % 97; return r; }

export function validRf(ref: string): boolean {
  const s = ref.replace(/\s+/g, "").toUpperCase();
  if (!/^RF\d{2}[A-Z0-9]{1,21}$/.test(s)) return false;
  const moved = s.slice(4) + s.slice(0, 4);
  return mod97([...moved].map((c) => (/[A-Z]/.test(c) ? String(c.charCodeAt(0) - 55) : c)).join("")) === 1;
}

export function validBelgian(ref: string): boolean {
  const d = digits(ref);
  if (d.length !== 12) return false;
  const r = mod97(d.slice(0, 10));
  return (r === 0 ? 97 : r) === +d.slice(10);
}

/** Recursive modulo 10 (Swiss ESR / QR-reference, German "Prüfziffer nach Modulo 10"). The last digit is the check digit. */
export function validMod10Recursive(ref: string): boolean {
  const d = digits(ref);
  if (d.length < 2) return false;
  const T = [0, 9, 4, 6, 8, 2, 7, 1, 3, 5];
  let carry = 0;
  for (const c of d.slice(0, -1)) carry = T[(carry + +c) % 10];
  return (10 - carry) % 10 === +d.slice(-1);
}
export const validSwissQrr = (ref: string) => digits(ref).length === 27 && validMod10Recursive(ref);

/** Finnish viitenumero: 4 to 20 digits, check digit with weights 7-3-1 from the right. */
export function validFinnish(ref: string): boolean {
  const d = digits(ref);
  if (d.length < 4 || d.length > 20) return false;
  let sum = 0;
  const w = [7, 3, 1];
  for (let i = d.length - 2, k = 0; i >= 0; i--, k++) sum += +d[i] * w[k % 3];
  return (10 - (sum % 10)) % 10 === +d[d.length - 1];
}

/** Luhn (modulus 10 with weights 2-1): Swedish OCR, Norwegian KID (type 10), Danish FIK 71. */
export function validLuhn(ref: string): boolean {
  const d = digits(ref);
  if (d.length < 2) return false;
  let sum = 0;
  for (let i = d.length - 1, k = 0; i >= 0; i--, k++) { let v = +d[i] * (k % 2 === 1 ? 2 : 1); if (v > 9) v -= 9; sum += v; }
  return sum % 10 === 0;
}
/** Norwegian KID with modulus 11: weights 2..7 from the right. */
export function validKidMod11(ref: string): boolean {
  const d = digits(ref);
  if (d.length < 2) return false;
  let sum = 0;
  for (let i = d.length - 2, k = 0; i >= 0; i--, k++) sum += +d[i] * (2 + (k % 6));
  const c = 11 - (sum % 11);
  return (c === 11 ? 0 : c) === +d[d.length - 1] && c !== 10;
}

/** The three field check digits of a Brazilian boleto "linha digitável" (47 digits). Each field has its own modulo 10 digit. */
export function validBoletoFields(line: string): boolean {
  const d = digits(line);
  if (d.length !== 47) return false;
  const dv10 = (s: string) => { let sum = 0; for (let i = s.length - 1, k = 0; i >= 0; i--, k++) { let v = +s[i] * (k % 2 === 0 ? 2 : 1); if (v > 9) v = Math.floor(v / 10) + (v % 10); sum += v; } return (10 - (sum % 10)) % 10; };
  return [[0, 9, 9], [10, 20, 20], [21, 31, 31]].every(([a, b, c]) => dv10(d.slice(a, b)) === +d[c]);
}

/** Mexican CLABE (18 digits): weights 3-7-1 on the first 17 digits. */
export function validClabe(ref: string): boolean {
  const d = digits(ref);
  if (d.length !== 18) return false;
  const w = [3, 7, 1];
  let sum = 0;
  for (let i = 0; i < 17; i++) sum += (+d[i] * w[i % 3]) % 10;
  return (10 - (sum % 10)) % 10 === +d[17];
}

const LABEL = String.raw`(?:payment\s+ref(?:erence)?|betalingskenmerk|betalingsreferentie|referentie|verwendungszweck|referenznummer|zahlungsreferenz|r[eé]f[eé]rence|riferimento|referencia|refer[eê]ncia|viitenumero|viite|referensnummer|referansenummer|betalingsreferanse|reference\s+number)`;
const HIT = (scheme: RefScheme, label: string, raw: string, valid: boolean, why: string): RefHit => ({ scheme, label, raw: raw.trim(), valid, why });

/** Every structured reference and bill-slip number found in the text, with whether its check digits hold. */
export function findPaymentReferences(text: string): RefHit[] {
  const t = text.slice(0, 200_000);
  const out: RefHit[] = [];
  const seen = new Set<string>();
  const add = (h: RefHit) => { const k = `${h.scheme}|${digits(h.raw) || h.raw.replace(/\s/g, "")}`; if (!seen.has(k) && out.length < 40) { seen.add(k); out.push(h); } };

  for (const m of t.matchAll(/\bRF\d{2}(?:[ ]?[A-Z0-9]{1,4}){1,6}\b/g)) add(HIT("rf", "ISO 11649 creditor reference", m[0], validRf(m[0]), "The two check digits after RF do not fit the rest (ISO 11649, modulo 97)."));
  for (const m of t.matchAll(/(?:\+{3}|\*{3})\s?(\d{3})\s?\/\s?(\d{4})\s?\/\s?(\d{5})\s?(?:\+{3}|\*{3})/g)) add(HIT("be-ogm", "Belgian structured communication", m[0], validBelgian(m[1] + m[2] + m[3]), "The last two digits are not the remainder of the first ten divided by 97."));
  for (const m of t.matchAll(/\b(\d{2}(?:[ ]?\d{5}){5})\b/g)) {
    if (digits(m[1]).length !== 27) continue;
    if (new RegExp(`(?:${LABEL}|qr|esr|referenz|riferimento)[^\\n]{0,40}${m[1].replace(/ /g, "\\s?")}`, "i").test(t)) add(HIT("ch-qrr", "Swiss QR reference", m[1], validSwissQrr(m[1]), "The last digit is not the check digit of the 26 before it (recursive modulo 10)."));
  }
  for (const m of t.matchAll(new RegExp(`${LABEL}\\s*[:.#-]?\\s*(\\d[\\d ]{2,24}\\d)`, "gi"))) {
    const d = digits(m[1]);
    if (/(?:viitenumero|viite|referensnummer)/i.test(m[0]) && d.length >= 4 && d.length <= 20) add(HIT("fi-viite", "Finnish reference number", m[1], validFinnish(d), "The last digit is not the check digit (weights 7-3-1)."));
  }
  for (const m of t.matchAll(/\b(OCR|KID|FIK|\+71<?)\s*(?:no\.?|nr\.?|number|nummer)?\s*[:.#-]?\s*(\d[\d ]{3,28}\d)/gi)) {
    const d = digits(m[2]), tag = m[1].toUpperCase();
    if (tag === "OCR") add(HIT("se-ocr", "Swedish OCR number", m[2], validLuhn(d), "The last digit is not the check digit (modulo 10)."));
    else if (tag === "KID") add(HIT("no-kid", "Norwegian KID", m[2], validLuhn(d) || validKidMod11(d), "The last digit is not the check digit (modulo 10 or 11)."));
    else if (d.length === 15) add(HIT("dk-fik", "Danish FIK payment number", m[2], validLuhn(d), "The last digit is not the check digit (modulo 10)."));
  }
  for (const m of t.matchAll(/\b(\d{5}[. ]?\d{5}\s+\d{5}[. ]?\d{6}\s+\d{5}[. ]?\d{6}\s+\d\s+\d{14})\b/g)) add(HIT("br-boleto", "Brazilian boleto (linha digitável)", m[1], validBoletoFields(m[1]), "One of the three field check digits does not fit its digits (modulo 10)."));
  for (const m of t.matchAll(/\bCLABE\b\s*(?:interbancaria)?\s*[:.#-]?\s*(\d[\d ]{16,24}\d)/gi)) if (digits(m[1]).length === 18) add(HIT("mx-clabe", "Mexican CLABE account", m[1], validClabe(m[1]), "The last digit is not the check digit (weights 3-7-1)."));
  return out;
}
