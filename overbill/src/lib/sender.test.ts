import { expect, it } from "vitest";
import { senderName } from "./sender";

it("never signs a message as the sample profile", () => {
  expect(senderName({ id: "u-demo", name: "Demo User" })).toBe("");
  expect(senderName({ id: "u-demo", name: "Mei Wong" })).toBe("Mei Wong");
  expect(senderName({ id: "u1", name: "Demo User" })).toBe("Demo User");
});
