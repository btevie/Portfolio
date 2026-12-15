import { afterAll, describe, expect, it } from "vitest";
import { invoice } from "./audit/eval/fixtures";
import { dueDatesCalendar, deadlinesCalendar } from "./calendar";
import { addDaysISO, dayOf, daysBetweenISO, isOverdueISO, periodEndISO, periodOfISO, todayISO } from "./calendar-date";
import { createSeedState } from "./data/seed";
import { paymentStatusAt } from "./data/selectors";
import { upcomingDeadlines } from "./deadlines";
import { cashFlow } from "./insights";
import { replyEvent } from "./ingest/reply-link";

/** Zones chosen for trouble: far ahead of and behind UTC, half-hour offsets, and ones that change clocks near the dates used below. */
const ZONES = ["UTC", "Pacific/Kiritimati", "Pacific/Pago_Pago", "America/Los_Angeles", "Europe/Amsterdam", "Australia/Lord_Howe", "America/Sao_Paulo", "Asia/Kolkata"];
const original = process.env.TZ;
afterAll(() => { if (original === undefined) delete process.env.TZ; else process.env.TZ = original; });
const inZone = (tz: string, fn: () => void) => { process.env.TZ = tz; fn(); };
const each = (name: string, fn: (tz: string) => void) => it(name, () => { for (const tz of ZONES) inZone(tz, () => fn(tz)); });

describe("calendar dates stay the same day in every timezone", () => {
  it("the zones really differ here (so the tests below mean something)", () => {
    const offsets = new Set(ZONES.map((tz) => { process.env.TZ = tz; return new Date(2026, 6, 1, 12).getTimezoneOffset(); }));
    expect(offsets.size).toBeGreaterThan(4);
  });

  each("today is the person's own day, never the UTC day", (tz) => {
    const justAfterMidnight = new Date(2026, 2, 29, 0, 30); // 00:30 local, the day clocks change in Europe
    const justBeforeMidnight = new Date(2026, 9, 25, 23, 45);
    expect(todayISO(justAfterMidnight), tz).toBe("2026-03-29");
    expect(todayISO(justBeforeMidnight), tz).toBe("2026-10-25");
  });

  each("adding days is pure calendar arithmetic across clock changes and leap days", (tz) => {
    expect(addDaysISO("2026-03-28", 1), tz).toBe("2026-03-29");
    expect(addDaysISO("2026-03-28", 2), tz).toBe("2026-03-30");
    expect(addDaysISO("2026-10-24", 2), tz).toBe("2026-10-26");
    expect(addDaysISO("2026-03-01", 30), tz).toBe("2026-03-31");
    expect(addDaysISO("2028-02-28", 1), tz).toBe("2028-02-29");
    expect(addDaysISO("2027-02-28", 1), tz).toBe("2027-03-01");
    expect(addDaysISO("2026-01-01", -1), tz).toBe("2025-12-31");
    expect(addDaysISO("2026-02-30", 1), tz).toBeNull();
    expect(addDaysISO("tomorrow", 1), tz).toBeNull();
  });

  each("counting days between dates gives whole days", (tz) => {
    expect(daysBetweenISO("2026-03-22", "2026-03-29"), tz).toBe(7);
    expect(daysBetweenISO("2026-10-18", "2026-10-25"), tz).toBe(7);
    expect(daysBetweenISO("2026-03-01", "2026-04-01"), tz).toBe(31);
    expect(daysBetweenISO("2026-04-01", "2026-03-01"), tz).toBe(-31);
    expect(daysBetweenISO("2026-02-31", "2026-03-01"), tz).toBeNull();
  });

  each("a bill due today is not overdue until tomorrow", (tz) => {
    expect(isOverdueISO("2026-11-30", "2026-11-30"), tz).toBe(false);
    expect(isOverdueISO("2026-11-30", "2026-12-01"), tz).toBe(true);
    expect(isOverdueISO("2026-12-01", "2026-11-30"), tz).toBe(false);
    expect(isOverdueISO("", "2026-11-30"), tz).toBe(false);
    const bill = invoice({ dueDate: "2026-03-29" });
    expect(paymentStatusAt(bill, "2026-03-29"), tz).toBe("unpaid");
    expect(paymentStatusAt(bill, "2026-03-30"), tz).toBe("overdue");
    expect(paymentStatusAt({ ...bill, paymentStatus: "paid" }, "2027-01-01"), tz).toBe("paid");
  });

  each("cash-flow buckets do not move with the timezone", (tz) => {
    const bills = [invoice({ id: "a", dueDate: "2026-03-28" }), invoice({ id: "b", dueDate: "2026-03-29" }), invoice({ id: "c", dueDate: "2026-04-28" }), invoice({ id: "d", dueDate: "2026-04-29" })];
    const flow = cashFlow(bills, "2026-03-29")[0];
    const where = Object.fromEntries(flow.buckets.flatMap((b) => b.invoices.map((i) => [i.id, b.bucket])));
    expect(where, tz).toEqual({ a: "overdue", b: "next30", c: "next30", d: "next60" });
  });

  each("close periods end on the real last day, leap years included", (tz) => {
    expect(periodEndISO("2026-02"), tz).toBe("2026-02-28");
    expect(periodEndISO("2028-02"), tz).toBe("2028-02-29");
    expect(periodEndISO("2026-12"), tz).toBe("2026-12-31");
    expect(periodEndISO("2026-13"), tz).toBeNull();
    expect(periodOfISO("2026-03-31"), tz).toBe("2026-03");
    expect(periodOfISO("2026-03-32"), tz).toBeNull();
  });

  each("a saved moment becomes the person's own calendar day", (tz) => {
    const at = "2026-03-31T23:30:00-05:00";
    expect(dayOf(at), tz).toBe(todayISO(new Date(at)));
    expect(dayOf("not a time"), tz).toBe("");
    expect(dayOf(new Date(2026, 2, 29, 0, 30)), tz).toBe("2026-03-29");
  });

  each("calendar files keep the due day, with an all-day end the next day", (tz) => {
    const ics = dueDatesCalendar([invoice({ id: "x", dueDate: "2026-03-31" }), invoice({ id: "y", dueDate: "2026-12-31" })], new Set(), new Date("2026-01-01T00:00:00Z"));
    expect(ics, tz).toContain("DTSTART;VALUE=DATE:20260331");
    expect(ics, tz).toContain("DTEND;VALUE=DATE:20260401");
    expect(ics, tz).toContain("DTEND;VALUE=DATE:20270101");
    const dl = deadlinesCalendar([{ id: "d", date: "2028-02-28", label: "Appeal", source: "letter", title: "x" }]);
    expect(dl, tz).toContain("DTEND;VALUE=DATE:20280229");
  });

  each("a date that is not on the calendar is left out of a calendar file instead of crashing it", (tz) => {
    expect(() => dueDatesCalendar([invoice({ dueDate: "2026-02-30" })], new Set()), tz).not.toThrow();
    expect(dueDatesCalendar([invoice({ dueDate: "2026-02-30" })], new Set()), tz).not.toContain("BEGIN:VEVENT");
    expect(() => deadlinesCalendar([{ id: "d", date: "2026-13-01", label: "x", source: "y", title: "z" }]), tz).not.toThrow();
  });

  each("a deadline that falls today stays on the list all day, and drops off tomorrow", (tz) => {
    const seed = createSeedState();
    const vendor = { ...seed.vendors[0], contract: { renewalDate: "2026-06-15", noticeDays: 0 } };
    const state = { ...seed, invoices: [], recovery: [], vendors: [vendor] };
    const lateToday = new Date(2026, 5, 15, 23, 30).getTime(), earlyTomorrow = new Date(2026, 5, 16, 0, 30).getTime();
    expect(upcomingDeadlines(state, {}, lateToday).map((d) => d.date), tz).toContain("2026-06-15");
    expect(upcomingDeadlines(state, {}, earlyTomorrow).map((d) => d.date), tz).not.toContain("2026-06-15");
  });

  each("an email's date lands on the person's own day and never in the future", (tz) => {
    const mail = { from: "a@b.c", subject: "Re", text: "ok", date: "Mon, 14 Dec 2026 23:30:00 -0500" };
    const e = replyEvent(mail, "2026-12-31");
    expect("date" in e && e.date, tz).toBe(dayOf(new Date(mail.date)));
    expect("date" in e && e.date, tz).toBe(replyEvent(mail, "2026-12-31") && ("date" in e ? e.date : ""));
    expect("date" in replyEvent(mail, "2020-01-01") && (replyEvent(mail, "2020-01-01") as { date: string }).date, tz).toBe("2020-01-01");
  });
});
