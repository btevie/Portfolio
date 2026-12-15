import { describe, expect, it } from "vitest";
import { ERASE_WORD, eraseGate } from "./erase-guard";

const base = { typed: "", backedUp: false, withoutBackup: false, hasOwnData: true };

describe("safe local reset gate", () => {
  it("needs a backup choice and the exact word, both", () => {
    expect(eraseGate({ ...base, typed: ERASE_WORD }).canErase).toBe(false); // word but no backup decision
    expect(eraseGate({ ...base, backedUp: true }).canErase).toBe(false); // backup but no word
    expect(eraseGate({ ...base, backedUp: true, typed: ERASE_WORD }).canErase).toBe(true);
    expect(eraseGate({ ...base, withoutBackup: true, typed: ERASE_WORD }).canErase).toBe(true);
  });
  it("only the word in capitals counts", () => {
    for (const typed of ["delete", "Delete", "DELET", "DELETE ME", "", " "]) expect(eraseGate({ ...base, backedUp: true, typed }).wordOk).toBe(false);
    expect(eraseGate({ ...base, backedUp: true, typed: "  DELETE  " }).wordOk).toBe(true); // stray spaces around it are forgiven
  });
  it("asks for no backup when there is nothing of the person's own to lose", () => {
    expect(eraseGate({ ...base, hasOwnData: false, typed: ERASE_WORD }).canErase).toBe(true);
  });
  it("says what is still missing, backup first", () => {
    expect(eraseGate(base).hint).toMatch(/backup/i);
    expect(eraseGate({ ...base, backedUp: true }).hint).toMatch(/DELETE/);
    expect(eraseGate({ ...base, backedUp: true, typed: ERASE_WORD }).hint).toMatch(/cannot be undone/i);
  });
});
