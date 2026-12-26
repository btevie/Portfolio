
export interface ParsedContractTerms {
  renewalDate?: string;
  /** Notice in days. For month-based notice this is exact calendar-month arithmetic from `renewalDate` when it is known, else an approximation (see `noticeMonths`). */
  noticeDays?: number;
  /** Set when the contract states the notice in calendar months. */
  noticeMonths?: number;
  upliftCapPct?: string;
  matchedNotes: string[];
  /** The sentence each term was read from, so the UI can show the person what was understood. */
  sources?: { renewalDate?: string; noticeDays?: string; upliftCapPct?: string };
  /** The renewal date was written like 03-04-2027 and could be 3 April or March 4: read day-first (Dutch), but worth checking. */
  renewalDateAmbiguous?: boolean;
}

const realDate = (y: number, m: number, d: number): string | null => {
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCMonth() !== m - 1) return null;
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
};

/** Calendar months before an ISO date, clamped to the end of a shorter month (31 May minus 3 months = 28/29 Feb). */
export function subtractCalendarMonths(iso: string, months: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const total = y * 12 + (m - 1) - months;
  const ny = Math.floor(total / 12), nm = total % 12;
  const last = new Date(Date.UTC(ny, nm + 1, 0)).getUTCDate();
  return `${ny}-${String(nm + 1).padStart(2, "0")}-${String(Math.min(d, last)).padStart(2, "0")}`;
}

const daysBetweenIso = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

const MONTH_NAMES = [["january", "januari"], ["february", "februari"], ["march", "maart"], ["april"], ["may", "mei"], ["june", "juni"], ["july", "juli"], ["august", "augustus"], ["september"], ["october", "oktober"], ["november"], ["december"]];
const MONTH_NUMBER = new Map(MONTH_NAMES.flatMap((names, i) => names.map((n) => [n, i + 1] as const)));
const MONTH = [...MONTH_NUMBER.keys()].join("|");
/** "1 april 2027", "15th March 2027" or "April 1, 2027". A month without a day is not a date. */
const WRITTEN_DATE = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th|e)?\\s+(?:of\\s+)?(${MONTH})\\s+(20\\d{2})\\b|\\b(${MONTH})\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(20\\d{2})\\b`, "gi");

/** The sentence (or line) of `text` that contains index `at`, trimmed and capped. */
function sentenceAround(text: string, at: number): string {
  let start = at;
  while (start > 0 && !/[.!?\n]/.test(text[start - 1])) start--;
  let end = at;
  while (end < text.length && !/[!?\n]/.test(text[end]) && !(text[end] === "." && !/\d/.test(text[end + 1] ?? ""))) end++;
  const s = text.slice(start, Math.min(end + 1, text.length)).trim();
  return s.length > 240 ? `${s.slice(0, 237)}...` : s;
}

export function parseContractText(raw: string): ParsedContractTerms {
  const text = raw.trim();
  if (!text) return { matchedNotes: [] };

  const out: ParsedContractTerms = { matchedNotes: [] };
  const sources: NonNullable<ParsedContractTerms["sources"]> = {};

  const capMatch =
    text.match(/(?:max(?:imaal|imum)?|cap(?:ped)?(?:\s+at)?|ten\s+hoogste|niet\s+meer\s+dan)\s*(\d{1,2}(?:[.,]\d{1,2})?)\s*%/i) ??
    text.match(/(\d{1,2}(?:[.,]\d{1,2})?)\s*%\s*(?:max(?:imaal|imum)?|cap|indexatie\s*max|uplift\s*cap)/i);
  if (capMatch && capMatch[1]) {
    const pct = capMatch[1].replace(",", ".");
    out.upliftCapPct = pct;
    out.matchedNotes.push(`Price cap: ${pct}%`);
    sources.upliftCapPct = sentenceAround(text, capMatch.index ?? 0);
  }

  // Renewal date first: month-based notice is converted to days against it. A start date is not a renewal, a labelled end date wins,
  // and with several unlabelled dates there is nothing to go on, so it is left for the person to type.
  const RENEWAL_CUE = /(renew\w*|verleng\w*|expir\w*|einddatum|end\s+date|ends?|until|t\/m|looptijd\s+tot|tot)\s*(?:on|op|per|date|datum)?\s*[:-]?\s*$/i;
  const START_CUE = /(start\w*|ingang\w*|effective|commenc\w*|begin\w*|signed|getekend)\s*(?:on|op|per|date|datum)?\s*[:-]?\s*$/i;
  const found: { iso: string; index: number; ambiguous: boolean }[] = [];
  for (const m of text.matchAll(/\b(20\d{2})-(\d{2})-(\d{2})\b|\b(\d{1,2})[-/.](\d{1,2})[-/.](20\d{2})\b/g)) {
    if (m[1]) { const iso = realDate(+m[1], +m[2], +m[3]); if (iso) found.push({ iso, index: m.index ?? 0, ambiguous: false }); continue; }
    const a = +m[4], b = +m[5], y = +m[6];
    const dayFirst = realDate(y, b, a), monthFirst = realDate(y, a, b); // Dutch: dd-mm-yyyy; month-first only when day-first is impossible
    const iso = dayFirst ?? monthFirst;
    if (iso) found.push({ iso, index: m.index ?? 0, ambiguous: Boolean(monthFirst && dayFirst !== monthFirst) });
  }
  for (const m of text.matchAll(WRITTEN_DATE)) {
    const iso = realDate(+(m[3] ?? m[6]), MONTH_NUMBER.get((m[2] ?? m[4]).toLowerCase())!, +(m[1] ?? m[5]));
    if (iso) found.push({ iso, index: m.index ?? 0, ambiguous: false });
  }
  found.sort((a, b) => a.index - b.index);
  const before = (d: { index: number }) => text.slice(Math.max(0, d.index - 40), d.index);
  const candidates = found.filter((d) => !START_CUE.test(before(d)));
  const chosen = found.find((d) => RENEWAL_CUE.test(before(d))) ?? (candidates.length === 1 ? candidates[0] : undefined);
  if (chosen) {
    out.renewalDate = chosen.iso;
    sources.renewalDate = sentenceAround(text, chosen.index);
    if (chosen.ambiguous) out.renewalDateAmbiguous = true;
  } else if (found.length > 1) out.matchedNotes.push("Several dates found and none is labelled as the renewal date: enter it yourself.");
  if (out.renewalDate) out.matchedNotes.push(`Renewal date: ${out.renewalDate}${out.renewalDateAmbiguous ? " (check day/month order)" : ""}`);

  const noticeMatch =
    text.match(/(?:opzegtermijn(?:\s+van)?|notice(?:\s+period)?(?:\s+of)?)\s*(\d{1,3})\s*(dag|dagen|day|days|maand|maanden|month|months|week|weken|weeks)/i) ??
    text.match(/(\d{1,3})\s*(dag|dagen|day|days|maand|maanden|month|months)\s*(?:opzegtermijn|notice)/i);
  if (noticeMatch && noticeMatch[1] && noticeMatch[2]) {
    const n = Number(noticeMatch[1]);
    const unit = noticeMatch[2].toLowerCase();
    const isMonths = unit.startsWith("maand") || unit.startsWith("month");
    let days = unit.startsWith("week") || unit.startsWith("weken") ? n * 7 : n;
    if (isMonths) {
      // Calendar months, not 30-day blocks: three months before 1 June is 1 March (92 days), not 90.
      days = out.renewalDate ? daysBetweenIso(subtractCalendarMonths(out.renewalDate, n), out.renewalDate) : Math.round((n * 365) / 12);
      if (n > 0 && n <= 36) out.noticeMonths = n;
    }
    if (days > 0 && days <= 999 && (!isMonths || n <= 36)) {
      out.noticeDays = days;
      out.matchedNotes.push(isMonths ? `Notice: ${n} month${n === 1 ? "" : "s"} (${out.renewalDate ? `${days} days before ${out.renewalDate}` : `about ${days} days`})` : `Notice: ${days} days`);
      sources.noticeDays = sentenceAround(text, noticeMatch.index ?? 0);
    }
  }

  if (Object.keys(sources).length) out.sources = sources;
  return out;
}
