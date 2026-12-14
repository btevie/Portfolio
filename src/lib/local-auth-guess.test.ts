import { describe, expect, it } from "vitest";
import { guessablePassword } from "./local-auth";

describe("guessable passwords", () => {
  it("refuses common words, the email name and the person's name", () => {
    expect(guessablePassword("Password-2026!!", "sam@example.com", "Sam")).not.toBeNull();
    expect(guessablePassword("blue jordan kettle", "jordan@example.com", "J")).not.toBeNull();
    expect(guessablePassword("blue morgan kettle", "a@example.com", "Morgan Lee")).not.toBeNull();
  });
  it("accepts a few unrelated words", () => {
    expect(guessablePassword("correct horse battery", "sam@example.com", "Sam Tester")).toBeNull();
  });
});
