import { describe, expect, it } from "vitest";
import { looksMedical as inboxMedical } from "../server/inbox";
import { isMedicalText } from "./extraction/medical-text";
import { looksMedical } from "./medical";

describe("Dutch medical wording", () => {
  it.each(["Factuur Tandartspraktijk De Linde", "Huisartsenpraktijk Centrum nota", "factuur-mondzorg.pdf", "factuur_tandarts.pdf", "Nota Rontgenfoto", "Fysiotherapie Noord", "Apothekersrekening"])("keeps %s off the server and away from the AI reader", (t) => {
    expect(inboxMedical(t)).toBe(true);
    expect(isMedicalText(t.replace(/_/g, " "))).toBe(true);
  });
  it("sees a dental bill even when the practice name was misread", () => expect(looksMedical("De Linde", ["Periodiek mondonderzoek", "Rontgenfoto"])).toBe(true));
  it.each(["Factuur KPN internet", "Energie jaarnota", "Bol.com order"])("leaves %s alone", (t) => expect(inboxMedical(t)).toBe(false));
});
