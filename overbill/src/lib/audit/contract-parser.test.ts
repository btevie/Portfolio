import { describe, expect, it } from "vitest";
import { parseContractText, subtractCalendarMonths } from "./contract-parser";

describe("parseContractText", () => {
  it("keeps the old shape for days, cap and ISO date", () => {
    const r = parseContractText("Opzegtermijn 30 dagen. Indexatie maximaal 5%. Verlenging 2027-03-01.");
    expect(r).toMatchObject({ noticeDays: 30, upliftCapPct: "5", renewalDate: "2027-03-01" });
    expect(r.matchedNotes.length).toBe(3);
  });
  it("uses calendar months, not 30-day blocks, when the renewal date is known", () => {
    const r = parseContractText("Contract eindigt 2027-06-01. Opzegtermijn 3 maanden.");
    expect(r.noticeMonths).toBe(3);
    expect(r.noticeDays).toBe(92); // 1 March to 1 June
    expect(parseContractText("Einddatum 2027-03-31. Opzegtermijn 1 maand.").noticeDays).toBe(31); // 28 Feb... clamped: 2027-02-28
  });
  it("approximates months when there is no date", () => {
    const r = parseContractText("Notice period of 2 months");
    expect(r.noticeMonths).toBe(2);
    expect(r.noticeDays).toBe(61);
  });
  it("converts weeks", () => expect(parseContractText("opzegtermijn 2 weken").noticeDays).toBe(14));
  it("subtractCalendarMonths clamps to month end and crosses years", () => {
    expect(subtractCalendarMonths("2027-05-31", 3)).toBe("2027-02-28");
    expect(subtractCalendarMonths("2028-05-31", 3)).toBe("2028-02-29");
    expect(subtractCalendarMonths("2027-01-15", 2)).toBe("2026-11-15");
  });
  it("reads dd-mm-yyyy day-first and flags the ambiguity", () => {
    const r = parseContractText("Het contract loopt af op 03-04-2027.");
    expect(r.renewalDate).toBe("2027-04-03");
    expect(r.renewalDateAmbiguous).toBe(true);
  });
  it("does not flag an unambiguous date, and falls back to month-first only when day-first is impossible", () => {
    const a = parseContractText("verlenging 25-12-2027");
    expect(a.renewalDate).toBe("2027-12-25");
    expect(a.renewalDateAmbiguous).toBeUndefined();
    const b = parseContractText("renewal 12/25/2027");
    expect(b.renewalDate).toBe("2027-12-25");
    expect(b.renewalDateAmbiguous).toBe(true);
  });
  it("rejects impossible dates", () => {
    expect(parseContractText("einde 31-02-2027").renewalDate).toBeUndefined();
    expect(parseContractText("einde 2027-13-40").renewalDate).toBeUndefined();
  });
  it("returns the source sentence for each term", () => {
    const r = parseContractText("Welkom. Opzegtermijn 3 maanden voor einddatum. Prijsindexatie maximaal 4,5% per jaar. Looptijd tot 01-06-2027.");
    expect(r.sources?.noticeDays).toBe("Opzegtermijn 3 maanden voor einddatum.");
    expect(r.sources?.upliftCapPct).toContain("4,5%");
    expect(r.sources?.renewalDate).toContain("01-06-2027");
    expect(r.upliftCapPct).toBe("4.5");
  });
  it("returns an empty result for empty text", () => expect(parseContractText("  ")).toEqual({ matchedNotes: [] }));
});
