/**
 * Dutch dental prices have legal maximums set by the NZa, per performance code and year. Overbill ships NO price figures: the person loads
 * the official table, so every "above the maximum" rests on numbers they can point to. All money here is whole cents.
 */
export type Tariff = { year: number; code: string; maxCents: number; description: string };
export type DentalLine = { description: string; unitPrice: string; code?: string };
export type DentalResult =
  | { status: "above"; code: string; maxCents: number; chargedCents: number; overCents: number }
  | { status: "within"; code: string; maxCents: number; chargedCents: number }
  | { status: "unknown-code"; code: string }
  | { status: "no-code" };

const CODE = /^[A-Z]\d{2,3}$/;
/** A performance code written at the start of a line, as Dutch dental bills print it: "C002 Periodiek mondonderzoek". */
export const codeOf = (description: string): string | undefined => /^\s*([A-Za-z]\d{2,3})(?![A-Za-z0-9])/.exec(description)?.[1].toUpperCase();
export const normalCode = (s: string): string | undefined => { const c = s.trim().toUpperCase(); return CODE.test(c) ? c : undefined; };

export const isDental = (vendorName: string, descriptions: string[]): boolean =>
  /\b(?:tandarts|tandheelkund|mondzorg|mondhygi|mondonderzoek|orthodont|dental|dentist)/i.test([vendorName, ...descriptions].join(" \n "));

/** "28,50", "28.50" or "1.234,50" to cents; null when it is not a plain positive amount. */
export function cents(raw: string): number | null {
  let s = raw.trim().replace(/^€\s*/, "");
  if (/^\d{1,3}(\.\d{3})+,\d{1,2}$/.test(s)) s = s.replace(/\./g, "");
  s = s.replace(",", ".");
  return /^\d{1,7}(\.\d{1,2})?$/.test(s) ? Math.round(Number(s) * 100) : null;
}

/** Reads `year;code;max;description` (or commas, with quoted or dot decimals). Any bad row rejects the whole file: a half-read price table is worse than none. */
export function parseTariffs(csv: string): { tariffs: Tariff[] } | { error: string } {
  const rows = csv.replace(/^\uFEFF/, "").split(/\r?\n/).map((r) => r.trim()).filter(Boolean);
  const sep = rows[0]?.includes(";") ? ";" : ",";
  const cells = (r: string) => (r.match(new RegExp(`("(?:[^"]|"")*"|[^${sep}]*)(${sep}|$)`, "g")) ?? []).map((c) => c.replace(new RegExp(`${sep}$`), "").replace(/^"(.*)"$/, "$1").replace(/""/g, '"').trim());
  const head = cells(rows[0] ?? "").map((h) => h.toLowerCase());
  const at = (name: string) => head.indexOf(name);
  if (at("year") < 0 || at("code") < 0 || at("max") < 0) return { error: "The first row must name the columns: year, code, max (and optionally description)." };
  if (rows.length < 2 || rows.length > 5000) return { error: "The file needs between 1 and 5,000 price rows." };
  const tariffs: Tariff[] = [], seen = new Set<string>();
  for (let i = 1; i < rows.length; i++) {
    const c = cells(rows[i]), year = Number(c[at("year")]), code = normalCode(c[at("code")] ?? ""), maxCents = cents(c[at("max")] ?? "");
    if (!Number.isInteger(year) || year < 2015 || year > 2100 || !code || !maxCents) return { error: `Row ${i + 1} could not be read. Nothing was loaded.` };
    if (seen.has(`${year}:${code}`)) return { error: `Row ${i + 1}: ${code} appears twice for ${year}. Nothing was loaded.` };
    seen.add(`${year}:${code}`);
    tariffs.push({ year, code, maxCents, description: (c[at("description")] ?? "").slice(0, 200) });
  }
  return { tariffs };
}

export function checkDental(lines: DentalLine[], year: number, tariffs: Tariff[]): DentalResult[] {
  return lines.map((l) => {
    const code = l.code !== undefined ? normalCode(l.code) : codeOf(l.description);
    if (!code) return { status: "no-code" };
    const t = tariffs.find((x) => x.year === year && x.code === code), charged = cents(l.unitPrice);
    if (!t || charged === null) return { status: "unknown-code", code };
    return charged > t.maxCents ? { status: "above", code, maxCents: t.maxCents, chargedCents: charged, overCents: charged - t.maxCents } : { status: "within", code, maxCents: t.maxCents, chargedCents: charged };
  });
}

const euro = (c: number) => `€ ${(c / 100).toFixed(2).replace(".", ",")}`;

/** The question to send, in Dutch. It asks and never accuses: a reading or table mistake must not become a claim. */
export function dutchQuestion(bill: { number: string; date: string }, lines: DentalLine[], results: DentalResult[], year: number): string | null {
  const above = results.flatMap((r, i) => (r.status === "above" ? [`- ${r.code} (${lines[i].description.replace(/^\s*[A-Za-z]\d{2,3}\s*/, "")}): berekend ${euro(r.chargedCents)}, maximumtarief ${year} volgens mijn gegevens ${euro(r.maxCents)}.`] : []));
  const missing = results.flatMap((r, i) => (r.status === "no-code" ? [`- ${lines[i].description}`] : []));
  if (!above.length && !missing.length) return null;
  return ["Geachte heer, mevrouw,", "", `Ik heb een vraag over nota ${bill.number || "(zonder nummer)"} van ${bill.date}.`,
    ...(above.length ? ["", "Volgens mij liggen deze bedragen boven het NZa-maximumtarief. Kunt u dit nakijken en zo nodig een gecorrigeerde nota sturen?", ...above] : []),
    ...(missing.length ? ["", "Kunt u mij de prestatiecode geven van deze regels?", ...missing] : []),
    "", "Met vriendelijke groet,"].join("\n");
}
