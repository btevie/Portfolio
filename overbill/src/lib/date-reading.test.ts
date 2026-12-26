import { describe, expect, it } from "vitest";
import { otherReading, readTypedDate, spelledDate } from "./date-reading";

describe("date reading", () => {
  it("spells a date with the month as a word", () => {
    expect(spelledDate("2026-05-04")).toBe("4 May 2026");
    expect(spelledDate("2026-02-30")).toBeNull();
    expect(spelledDate("05/04/2026")).toBeNull();
  });
  it("offers the other reading only when both are real dates", () => {
    expect(otherReading("2026-05-04")).toBe("2026-04-05");
    expect(otherReading("2026-05-25")).toBeNull();
    expect(otherReading("2026-05-05")).toBeNull();
    expect(otherReading("garbage")).toBeNull();
  });
  it("never guesses a day/month date typed by hand", () => {
    expect(readTypedDate("2026-11-25")).toEqual({ kind: "ok", iso: "2026-11-25" });
    expect(readTypedDate("25/11/2026")).toEqual({ kind: "ok", iso: "2026-11-25" });
    expect(readTypedDate("11/25/2026")).toEqual({ kind: "ok", iso: "2026-11-25" });
    expect(readTypedDate("04/05/2026")).toEqual({ kind: "ambiguous", dayFirst: "2026-05-04", monthFirst: "2026-04-05" });
    expect(readTypedDate("05.05.2026")).toEqual({ kind: "ok", iso: "2026-05-05" });
    expect(readTypedDate("31/02/2026")).toEqual({ kind: "bad" });
    expect(readTypedDate("4/5/26")).toEqual({ kind: "bad" });
    expect(readTypedDate("  ")).toEqual({ kind: "empty" });
  });
});

describe("due-date wording", () => {
  it("counts whole calendar days and never reads a non-ISO date with the browser parser", async () => {
    const { daysUntilDue, dueWording } = await import("./date-reading");
    expect(daysUntilDue("2026-12-15", "2026-12-15")).toBe(0);
    expect(daysUntilDue("2026-12-14", "2026-12-15")).toBe(-1);
    expect(daysUntilDue("2027-01-01", "2026-12-15")).toBe(17);
    expect(daysUntilDue("05/11/2026", "2026-12-15")).toBeNull();
    expect(dueWording("2026-12-15", "2026-12-15")).toEqual({ text: "Due today", late: false });
    expect(dueWording("2026-12-10", "2026-12-15")).toEqual({ text: "5 days overdue", late: true });
    expect(dueWording("", "2026-12-15")).toEqual({ text: "No due date", late: false });
  });
});
