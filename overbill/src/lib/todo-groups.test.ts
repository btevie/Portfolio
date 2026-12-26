import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { todoGroup } from "./todo-groups";

describe("todoGroup", () => {
  it("keeps disputes out of Overdue", () => {
    expect(todoGroup({ id: "case:1", urgency: "overdue" })).toBe("follow");
    expect(todoGroup({ id: "inv:1", urgency: "overdue" })).toBe("overdue");
    expect(todoGroup({ id: "med:1:a", urgency: "soon" })).toBe("soon");
  });
});

describe("copy", () => {
  it("never promises a simulated example for an unreadable file", () => {
    for (const file of ["app/help/page.tsx", "components/landing/hero.tsx"]) expect(readFileSync(`src/${file}`, "utf8")).not.toMatch(/simulated/i);
  });
});
