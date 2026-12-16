import { describe, expect, it } from "vitest";
import { expandBundle } from "./expand";
import { prepareBatch, prepareFile, type PrepareDeps } from "./prepare";
import { explain, isLockedPdf, preflightBytes } from "./problems";
import { INTAKE_STEPS, stepStates } from "./stages";
import { zip } from "./test-fixtures";

const enc = new TextEncoder();
const bytes = (s: string) => enc.encode(s);
const csv = "description,quantity,unit_price\nHosting,2,10.00\n";
const file = (name: string, data: BlobPart) => new File([data], name);
const MB = 1024 * 1024;
const deps: PrepareDeps = { shrink: async (f) => f, validate: () => null, sniff: async () => null, maxBytes: 10 * MB };

describe("pre-flight checks", () => {
  it("catches an empty file, an oversized one and a locked PDF before any reader runs", () => {
    expect(preflightBytes({ name: "a.pdf", size: 0 }, new Uint8Array(), new Uint8Array(), MB)).toMatch(/empty/);
    expect(preflightBytes({ name: "a.pdf", size: 2 * MB }, bytes("%PDF-1.7"), bytes("x"), MB)).toMatch(/larger than 1 MB/);
    expect(preflightBytes({ name: "a.pdf", size: 900 }, bytes("%PDF-1.7"), bytes("trailer << /Root 1 0 R /Encrypt 12 0 R >>"), MB)).toMatch(/password-protected/);
    expect(preflightBytes({ name: "a.pdf", size: 900 }, bytes("%PDF-1.7"), bytes("trailer << /Root 1 0 R >>"), MB)).toBeNull();
    expect(preflightBytes({ name: "a.csv", size: 9 }, bytes("/Encrypt 1 0 R"), bytes(""), MB)).toBeNull(); // only PDFs are asked
  });
  it("sees the lock in the first bytes of a linearised PDF as well as the last", () => {
    expect(isLockedPdf(bytes("%PDF-1.4 << /Linearized 1 /Encrypt << /Filter /Standard >> >>"), bytes(""))).toBe(true);
    expect(isLockedPdf(bytes("%PDF-1.4 a story about /Encryption"), bytes("%%EOF"))).toBe(false);
  });
  it("gives each kind of problem plain words, a next step and only the buttons that make sense", () => {
    expect(explain('"a.pdf" is password-protected.')).toMatchObject({ code: "locked", actions: ["remove", "paste"] });
    expect(explain("This PDF could not be opened (it may be password-protected or damaged). Remove the password and try again.").code).toBe("locked");
    expect(explain('"a.png" is empty.')).toMatchObject({ code: "empty", actions: ["remove"] });
    expect(explain('"big.pdf" is larger than 10 MB.').code).toBe("too-big");
    expect(explain("This PDF has more than 5 pages. Export it as a CSV.").code).toBe("too-long");
    const scan = explain("This PDF has no selectable text (it looks like a scan).");
    expect(scan.code).toBe("scan");
    expect(scan.actions).toContain("retry");
    expect(scan.fix).toMatch(/paste/i);
    expect(explain("This ZIP file is damaged or not a ZIP.").code).toBe("damaged");
    expect(explain('"x.exe" isn\'t supported. Upload a PDF.').code).toBe("unsupported");
    const unknown = explain("");
    expect(unknown.message).toBeTruthy();
    expect(unknown.actions).toEqual(["retry", "paste", "remove"]);
  });
});

describe("a bad file never blocks the good ones", () => {
  it("prepares every file on its own, even when one cannot be looked at", async () => {
    const gone = file("gone.pdf", "%PDF-1.4 x");
    Object.defineProperty(gone, "slice", { value: () => { throw new Error("NotReadableError"); } });
    const locked = file("locked.pdf", "%PDF-1.7\ntrailer << /Encrypt 5 0 R >>");
    const out = await prepareBatch([file("a.csv", csv), gone, locked, file("empty.csv", ""), file("b.csv", csv)], deps);
    expect(out.map((o) => o.error === null)).toEqual([true, false, false, false, true]);
    expect(out[1].error).toMatch(/could not be opened/);
    expect(out[2].error).toMatch(/password-protected/);
    expect(out[3].error).toMatch(/empty/);
  });
  it("carries on with the original when making a photo smaller fails", async () => {
    const p = await prepareFile(file("p.csv", csv), { ...deps, shrink: async () => { throw new Error("no canvas"); } });
    expect(p).toMatchObject({ error: null, shrunk: false });
  });
  it("passes a smaller copy along and says so", async () => {
    const small = file("p.csv", csv);
    expect((await prepareFile(file("p.csv", csv + csv), { ...deps, shrink: async () => small })).shrunk).toBe(true);
  });

  it("opens a mixed drop: a corrupt ZIP, a file that throws, an empty file, and good files either side", async () => {
    const handle = file("lost.csv", csv);
    Object.defineProperty(handle, "size", { get() { throw new Error("handle lost"); } });
    const out = await expandBundle([file("one.csv", csv), file("broken.zip", "this is not a zip"), handle, file("empty.csv", ""), file("two.csv", csv + "Backup,1,5.00\n")]);
    expect(out.files.map((f) => f.name)).toEqual(["one.csv", "two.csv"]);
    expect(out.rejected.map((r) => r.name).sort()).toEqual(["broken.zip", "empty.csv", "lost.csv"]);
    expect(out.rejected.find((r) => r.name === "lost.csv")?.reason).toMatch(/handle lost/);
    expect(out.rejected.find((r) => r.name === "broken.zip")?.reason).toMatch(/ZIP/);
  });
  it("keeps the good files of a ZIP when one inside is damaged or wrong", async () => {
    const z = zip([["good.csv", csv, true], ["run.exe", "no"], ["also.csv", csv + "Extra,1,1.00\n"]]);
    const out = await expandBundle([new File([z], "bundle.zip")]);
    expect(out.files.map((f) => f.name).sort()).toEqual(["also.csv", "good.csv"]);
    expect(out.notes.join(" ")).toMatch(/not an invoice file type/);
  });
  it("reads an identical file inside a ZIP and loose only once", async () => {
    const out = await expandBundle([file("loose.csv", csv), new File([zip([["same.csv", csv]])], "b.zip")]);
    expect(out.files).toHaveLength(1);
    expect(out.notes.join(" ")).toMatch(/read once/);
  });
});

describe("cancelling", () => {
  it("stops between files and says it was stopped", async () => {
    const ac = new AbortController();
    const seen: string[] = [];
    const out = await expandBundle([file("a.csv", csv), file("b.csv", csv + "x,1,1\n"), file("c.csv", csv + "y,1,1\n")], { signal: ac.signal, onProgress: (p) => { seen.push(p.name); if (p.done === 1) ac.abort(); } });
    expect(out.cancelled).toBe(true);
    expect(out.files.length).toBeLessThan(3);
    expect(seen).not.toContain("c.csv");
  });
  it("opens nothing when stopped before it starts, and stops inside a ZIP too", async () => {
    const ac = new AbortController();
    ac.abort();
    expect((await expandBundle([file("a.csv", csv)], { signal: ac.signal })).files).toEqual([]);
    const inner = new AbortController();
    const z = zip([["1.csv", csv], ["2.csv", csv + "a,1,1\n"], ["3.csv", csv + "b,1,1\n"]]);
    const out = await expandBundle([new File([z], "b.zip")], { signal: inner.signal, onProgress: (p) => { if (p.done === 1) inner.abort(); } });
    expect(out.cancelled).toBe(true);
    expect(out.files.length).toBeLessThan(3);
  });
  it("an ordinary run is not marked cancelled", async () => {
    expect((await expandBundle([file("a.csv", csv)])).cancelled).toBeUndefined();
  });
});

describe("stages", () => {
  it("names four plain stages and marks only what has really happened", () => {
    expect([...INTAKE_STEPS]).toEqual(["Reading", "Parsing", "Checking", "Done"]);
    expect(stepStates(0, false)).toEqual(["active", "todo", "todo", "todo"]);
    expect(stepStates(2, false)).toEqual(["done", "done", "active", "todo"]);
    expect(stepStates(3, true)).toEqual(["done", "done", "done", "done"]);
  });
});
