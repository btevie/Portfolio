import { describe, expect, it } from "vitest";
import { answerIntake, cleanIntake, INTAKE_QUESTIONS, intakeReply, intakeTab, nextQuestion, type IntakeAnswers } from "./intake";
import { parseStoredState } from "./data/validate-state";
import { createSeedState } from "./data/seed";
import { looseRead } from "./extraction/loose";

describe("intake card", () => {
  it("asks four questions in order and is done after the last tap", () => {
    let a: IntakeAnswers = {};
    INTAKE_QUESTIONS.forEach((q, i) => {
      expect(nextQuestion(a)).toBe(i);
      expect(a.done).toBeUndefined();
      a = answerIntake(a, q.key, q.options[0].value);
      expect(intakeReply(q.key, a[q.key])).toBe(q.options[0].reply);
    });
    expect(a.done).toBe(true);
  });

  it("sends an emailed bill (or a skip) to the paste box and the rest to files", () => {
    expect([undefined, "email", "pdf", "photo", "paper"].map(intakeTab)).toEqual(["text", "text", "files", "files", "files"]);
  });

  it("drops unknown keys and values", () => {
    expect(cleanIntake({ priceUp: "yes", cancelled: "<b>", other: 1, done: "true" })).toEqual({ priceUp: "yes" });
    expect(cleanIntake("yes")).toBeUndefined();
  });

  it("survives storage, and a bad value never resets the other settings", () => {
    const seed = createSeedState();
    const load = (extra: object) => parseStoredState(JSON.stringify({ ...seed, settings: { ...seed.settings, currency: "GBP", ...extra } }))!.state.settings;
    expect(load({ intake: { where: "pdf", done: true }, details: "open" })).toMatchObject({ currency: "GBP", intake: { where: "pdf", done: true }, details: "open" });
    const bad = load({ intake: [1], details: "everything" });
    expect(bad.currency).toBe("GBP");
    expect(bad.intake).toBeUndefined();
    expect(bad.details).toBeUndefined();
  });
});

describe("currency warning against the usual currency", () => {
  const bill = "Acme Ltd\nHosting $20.00 USD\nTotal $20.00 USD";
  const warned = (text: string) => /not your usual/.test(looseRead(text, "EUR").notes?.join(" ") ?? "");
  it("warns when the bill only mentions another currency, and not when its header states one", () => {
    expect(warned(bill)).toBe(true);
    expect(warned(`Currency: USD\n${bill}`)).toBe(false);
  });
});
