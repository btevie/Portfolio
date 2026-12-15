import type { PhiProfile } from "./types";

/**
 * Personal health information masking. Pattern- and profile-based: it hides what it recognises (names you list, labelled
 * birth dates, member / policy / MRN / group numbers, SSNs, ICD-10 diagnosis codes) and never touches money or service dates.
 * It cannot promise that nothing identifying remains in free text.
 */
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const SEP = String.raw`[\s:#.\-]*`;
const LABELLED_ID = (labels: string) => new RegExp(String.raw`\b(${labels})${SEP}((?=[A-Z0-9\-]*\d)[A-Z0-9][A-Z0-9\-]{3,})`, "gi");
const DATE_ANY = String.raw`\d{1,4}[./-]\d{1,2}[./-]\d{1,4}|[A-Za-z]{3,9}\.? \d{1,2},? \d{4}`;

export type PhiStyle = "tag" | "dots";
const tag = (style: PhiStyle, label: string) => (style === "dots" ? "••••••" : `[${label}]`);

export function redactPhi(text: string, profile: PhiProfile = {}, style: PhiStyle = "tag"): string {
  let out = text.normalize("NFKC");
  // Listed values first: a name is also masked as "Last, First", and each part of a long name on its own.
  const nfkc = (s: string) => s.normalize("NFKC").trim(); // the profile is normalised like the text, or "José" typed two ways would not match
  const names = (profile.names ?? []).map(nfkc).filter(Boolean);
  for (const n of names) {
    const parts = n.split(/[\s,]+/).filter((p) => p.length >= 3);
    const swapped = parts.length === 2 ? [`${parts[1]},? ${parts[0]}`] : [];
    for (const p of [esc(n), ...swapped, ...parts.map(esc)]) out = out.replace(new RegExp(String.raw`(?<![\p{L}\p{N}])${p}(?![\p{L}\p{N}])`, "giu"), tag(style, "NAME"));
  }
  for (const d of profile.birthDates ?? []) if (nfkc(d)) out = out.split(nfkc(d)).join(tag(style, "DOB"));
  for (const id of profile.ids ?? []) if (nfkc(id).length >= 4) out = out.split(nfkc(id)).join(tag(style, "ID"));
  // Labelled values.
  out = out.replace(new RegExp(String.raw`\b(date of birth|birth ?date|d\.?o\.?b\.?)${SEP}(${DATE_ANY})`, "gi"), (_m, l: string) => `${l}: ${tag(style, "DOB")}`);
  out = out.replace(LABELLED_ID(String.raw`mrn|medical record(?: number| no\.?)?|chart(?: number| no\.?)?|patient (?:id|number|account)`), (_m, l: string) => `${l}: ${tag(style, "MRN")}`);
  out = out.replace(LABELLED_ID(String.raw`member(?: id| number| no\.?)?|subscriber(?: id| number)?|policy(?: id| number| no\.?)?|group(?: id| number| no\.?)?|beneficiary(?: id)?|insurance id|medicare(?: number| id)?|medicaid(?: number| id)?`), (_m, l: string) => `${l}: ${tag(style, "MEMBER ID")}`);
  out = out.replace(/\b\d{3}-\d{2}-\d{4}\b/g, tag(style, "SSN"));
  // Diagnosis codes: after a label (a whole list of them, dotted or not), and dotted ICD-10 anywhere (E11.65). Undotted codes alone could be HCPCS (J1234), so those are left.
  out = out.replace(/\b(diagnos[ie]s|dx|icd-?10(?:-cm)?)\b(?:\s*(?:code)?s?)?\s*[:#-]?\s*((?:[A-TV-Z]\d[0-9A-Z]{1,5}(?:\.[0-9A-Z]{1,4})?)(?:[\s,;/]+[A-TV-Z]\d[0-9A-Z]{1,5}(?:\.[0-9A-Z]{1,4})?)*)/gi, (_m, l: string) => `${l}: ${tag(style, "DIAGNOSIS")}`);
  out = out.replace(/\b[A-TV-Z]\d[0-9A-Z]\.[0-9A-Z]{1,4}\b/g, tag(style, "DIAGNOSIS"));
  return out;
}

/** Applies `redactPhi` to every string inside a value; numbers, booleans and keys are left as they are, so money survives. */
export function redactDeep<T>(v: T, profile: PhiProfile = {}, style: PhiStyle = "tag"): T {
  if (typeof v === "string") return redactPhi(v, profile, style) as T;
  if (Array.isArray(v)) return v.map((x) => redactDeep(x, profile, style)) as T;
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, redactDeep(x, profile, style)])) as T;
  return v;
}
