import { expect, it } from "vitest";
import { lifecycleSteps } from "./lifecycle";
import type { RecoveryRecord, RecoveryStatus } from "./types";

const rec = (status: RecoveryStatus) => ({ status }) as RecoveryRecord;

it.each([
  ["no case yet", undefined, ["current", "next", "later"]],
  ["a drafted case", rec("flagged"), ["current", "next", "later"]],
  ["sent", rec("disputed"), ["done", "current", "next"]],
  ["vendor replied", rec("vendor_responded"), ["done", "current", "next"]],
  ["a promise is not money back", rec("credit_issued"), ["done", "current", "next"]],
  ["money back", rec("recovered"), ["done", "done", "current"]],
])("%s", (_name, record, expected) => {
  expect(lifecycleSteps(record, "open")).toEqual(expected);
});

it("has no pills once the finding is closed without money to chase", () => {
  expect(lifecycleSteps(rec("dismissed"), "open")).toBeNull();
  expect(lifecycleSteps(undefined, "dismissed")).toBeNull();
  expect(lifecycleSteps(undefined, "resolved")).toBeNull();
});
