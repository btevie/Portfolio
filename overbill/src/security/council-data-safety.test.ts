import { describe, expect, it, vi } from "vitest";
import { panic, type WipeGroup } from "./panic";

function fakeStorage(keys: string[]) {
  const all = new Set(keys);
  return { all, storage: { get length() { return all.size; }, key: (i: number) => [...all][i] ?? null, removeItem: (k: string) => void all.delete(k) } };
}
const keys = ["overbill:v1", "overbill:vault", "overbill:pw", "overbill:recon:v1", "overbill-ws:client-a", "overbill:theme"];
const run = async (scope: "selected" | "all", groups: WipeGroup[]) => {
  const f = fakeStorage(keys), clearIdb = vi.fn(async () => true), clearSealed = vi.fn(async () => true);
  await panic(scope, groups, { dropMemory: () => {}, storage: f.storage, clearIdb, clearSealed });
  return { left: [...f.all].sort(), clearIdb, clearSealed };
};

describe("wipe scopes", () => {
  it("ticking only the lock leaves the readable invoices alone", async () => {
    const r = await run("selected", ["sealed"]);
    expect(r.clearIdb).not.toHaveBeenCalled();
    expect(r.clearSealed).toHaveBeenCalledOnce();
    expect(r.left).toContain("overbill:v1");
  });
  it("statements and client workspaces are data, not settings", async () => {
    expect((await run("selected", ["settings"])).left).toEqual(expect.arrayContaining(["overbill:recon:v1", "overbill-ws:client-a"]));
    const data = (await run("selected", ["data"])).left;
    expect(data).not.toContain("overbill:recon:v1");
    expect(data).not.toContain("overbill-ws:client-a");
  });
  it("wipe everything includes parked client workspaces", async () => {
    expect((await run("all", [])).left).toEqual([]);
  });
});
