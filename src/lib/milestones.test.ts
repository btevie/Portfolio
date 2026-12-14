import { describe, expect, it } from "vitest";
import { fresh, reached } from "./milestones";
const z = { checked: 0, disputed: 0, recovered: 0, currency: "EUR" };
describe("milestones", () => {
  it("nothing for a fresh account", () => expect(reached(z)).toEqual([]));
  it("tiers money", () => expect(reached({ ...z, recovered: 120 }).map((m) => m.id)).toEqual(["first-recovery", "recovered-50", "recovered-100"]));
  it("only reports unseen ones", () => expect(fresh({ ...z, checked: 10 }, ["first-check"]).map((m) => m.id)).toEqual(["checks-10"]));
});
