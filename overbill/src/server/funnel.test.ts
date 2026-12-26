import { describe, expect, it, beforeAll } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

describe("anonymous funnel", () => {
  beforeAll(() => { process.env.OVERBILL_DATA_DIR = mkdtempSync(path.join(tmpdir(), "funnel-")); });
  it("counts per day and step, and stores nothing else", async () => {
    const f = await import("./funnel");
    const day = new Date("2026-12-22T10:00:00Z");
    f.recordStep("landed", day); f.recordStep("landed", day); f.recordStep("copied_note", day);
    const s = f.funnelSummary(30, day);
    expect(s).toEqual([{ day: "2026-12-22", counts: { landed: 2, dropped: 0, saw_findings: 0, copied_note: 1 } }]);
  });
  it("covers exactly the days asked for, ending on the reference day", async () => {
    const f = await import("./funnel");
    for (const d of ["2026-01-01", "2026-01-02", "2026-01-03"]) f.recordStep("dropped", new Date(`${d}T10:00:00Z`));
    expect(f.funnelSummary(1, new Date("2026-01-02T10:00:00Z")).map((r) => r.day)).toEqual(["2026-01-02"]);
  });
  it("only accepts the four known steps", async () => {
    const f = await import("./funnel");
    expect(f.isStep("landed")).toBe(true);
    expect(f.isStep("email=a@b.c")).toBe(false);
    expect(f.isStep(undefined)).toBe(false);
  });
});
