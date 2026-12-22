/** A screen for things that must not reach a committed fixture. It catches patterns, not names: synthetic names are still a human's job. */
function ibanValid(s: string): boolean {
  const t = (s.slice(4) + s.slice(0, 4)).replace(/[A-Z]/g, (c) => String(c.charCodeAt(0) - 55));
  let r = 0;
  for (const d of t) r = (r * 10 + Number(d)) % 97;
  return r === 1;
}
const CHECKS: { name: string; find: (t: string) => boolean }[] = [
  { name: "iban", find: (t) => (t.toUpperCase().match(/\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]){11,30}\b/g) ?? []).some((m) => { const c = m.replace(/ /g, ""); for (let n = c.length; n >= 15; n--) if (ibanValid(c.slice(0, n))) return true; return false; }) },
  { name: "account or card number", find: (t) => /\d{9,}|\b(?:\d{4}[ -]){3}\d{4}\b/.test(t) },
  { name: "email", find: (t) => (t.match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g) ?? []).some((m) => !/@example\.(com|org|net)$/i.test(m)) },
  { name: "phone", find: (t) => /(?:\+\d{1,3}[ -]?\d{1,4}[ -]?\d{5,}|\b0\d{1,3}[ -]\d{6,}|\(\d{3}\) ?\d{3}-\d{4})/.test(t) },
  { name: "postcode", find: (t) => /\b[1-9]\d{3} ?[A-Z]{2}\b|\b[A-Z]{1,2}\d[A-Z\d]? \d[A-Z]{2}\b/.test(t) },
  { name: "street address", find: (t) => /\b\d+[a-z]? [A-Z][a-z]+ (?:Street|Road|Avenue|Lane|Drive|Boulevard)\b|[A-Z][a-z]+(?:straat|laan|weg|gracht|plein) \d+|[A-Z][a-z]+(?:straße|strasse) \d+/.test(t) },
];
export const privacyProblems = (text: string): string[] => CHECKS.filter((c) => c.find(text)).map((c) => c.name);
