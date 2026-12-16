import { expect, it } from "vitest";
import { safeMailto } from "./dispute-kit";

it("addresses the email only when given one plain address", () => {
  expect(safeMailto("Hi", "x", 1800, " billing@acme.com ")).toMatch(/^mailto:billing@acme\.com\?subject=Hi/);
  for (const bad of ["", "a@b.com,c@d.com", "a@b.com?bcc=me@x.com", "a@b.com\nbcc:x@y.z", "not an address"]) expect(safeMailto("Hi", "x", 1800, bad)).toMatch(/^mailto:\?subject=/);
});
