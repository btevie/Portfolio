/**
 * First-run intake: four one-tap questions on "Check a bill". The answers live in settings (sealed with everything else when
 * the lock is on) and only choose wording and where the cursor lands. No check, hold or verdict ever reads them.
 */
export const INTAKE_QUESTIONS = [
  { key: "priceUp", ask: "Did a price go up without anyone asking you?", options: [
    { value: "yes", label: "Yes", reply: "Add the old bill and the new one, and the prices get compared." },
    { value: "unsure", label: "Not sure", reply: "Add an old bill and a new one if you have both. The prices get compared." },
    { value: "no", label: "No", reply: "Good. Your first bill is what later ones get compared with." },
  ] },
  { key: "cancelled", ask: "Cancelled something lately?", options: [
    { value: "yes", label: "Yes", reply: "Add its bill and mark it cancelled. A bill dated after that is flagged." },
    { value: "meant", label: "Meant to", reply: "Add its bill. Subscriptions is where you track when it charges next." },
    { value: "no", label: "No", reply: "Noted." },
  ] },
  { key: "quoted", ask: "Were you quoted a price?", options: [
    { value: "written", label: "In writing", reply: "Add the quote under Reconcile and the bill is compared with it." },
    { value: "phone", label: "On the phone", reply: "You can type that price in after your first check." },
    { value: "no", label: "No", reply: "No problem. Totals and lines are still checked." },
  ] },
  { key: "where", ask: "Where’s that bill now?", options: [
    { value: "email", label: "In my email", reply: "Ready. Copy it and paste it right here." },
    { value: "pdf", label: "A PDF", reply: "Ready. Drop the PDF below." },
    { value: "photo", label: "A photo", reply: "Ready. Add the photo below." },
    { value: "paper", label: "On paper", reply: "Ready. Take a picture of it and add it below." },
  ] },
] as const;

export type IntakeKey = (typeof INTAKE_QUESTIONS)[number]["key"];
export type IntakeAnswers = Partial<Record<IntakeKey, string>> & { done?: boolean };
export const DETAIL_LEVELS = ["folded", "open"] as const;
export type DetailLevel = (typeof DETAIL_LEVELS)[number];

export const intakeReply = (key: IntakeKey, value: string | undefined): string =>
  INTAKE_QUESTIONS.find((q) => q.key === key)?.options.find((o) => o.value === value)?.reply ?? "";

/** The first question without an answer; the length of the list when all are answered. */
export function nextQuestion(a: IntakeAnswers): number {
  const i = INTAKE_QUESTIONS.findIndex((q) => !a[q.key]);
  return i < 0 ? INTAKE_QUESTIONS.length : i;
}

export function answerIntake(a: IntakeAnswers, key: IntakeKey, value: string): IntakeAnswers {
  const next = { ...a, [key]: value };
  return nextQuestion(next) === INTAKE_QUESTIONS.length ? { ...next, done: true } : next;
}

/** Which tab holds the bill, from the last answer. */
export const intakeTab = (where: string | undefined): "files" | "text" => (where && where !== "email" ? "files" : "text");

/** Stored or imported answers: unknown keys and values are dropped, never the rest of the settings. */
export function cleanIntake(x: unknown): IntakeAnswers | undefined {
  if (typeof x !== "object" || x === null || Array.isArray(x)) return undefined;
  const r = x as Record<string, unknown>;
  const out: IntakeAnswers = {};
  for (const q of INTAKE_QUESTIONS) {
    const v = r[q.key];
    if (typeof v === "string" && q.options.some((o) => o.value === v)) out[q.key] = v;
  }
  if (r.done === true) out.done = true;
  return Object.keys(out).length ? out : undefined;
}
