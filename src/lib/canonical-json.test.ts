import { describe, expect, it } from "vitest";
import { parseJsonStrict } from "./canonical-json";

describe("parseJsonStrict", () => {
  it("parses ordinary JSON", () => { expect(parseJsonStrict('{"a":[1,2,{"b":null}],"c":"x\\"y"}')).toEqual({ a: [1, 2, { b: null }], c: 'x"y' }); });
  it("rejects a repeated key, at any depth", () => {
    expect(() => parseJsonStrict('{"a":1,"a":2}')).toThrow(/duplicate/);
    expect(() => parseJsonStrict('{"x":{"k":1,"k":1}}')).toThrow(/duplicate/);
    expect(parseJsonStrict('{"a":{"k":1},"b":{"k":2}}')).toEqual({ a: { k: 1 }, b: { k: 2 } });
  });
  it("rejects trailing data, broken syntax and extreme nesting", () => {
    for (const bad of ['{"a":1} x', '{"a":}', "[1,,2]", '{"a"1}', "{", "x"]) expect(() => parseJsonStrict(bad), bad).toThrow();
    expect(() => parseJsonStrict("[".repeat(100) + "]".repeat(100))).toThrow(/deeply/);
  });
  it("drops prototype-steering keys", () => {
    const o = parseJsonStrict('{"__proto__":{"p":1},"ok":2}') as Record<string, unknown>;
    expect(Object.keys(o)).toEqual(["ok"]);
  });
});

import { canonicalize } from "./canonical-json";
describe("canonicalize", () => {
  it("is independent of key order and has no whitespace", () => {
    expect(canonicalize({ b: 1, a: [true, null, "x"] })).toBe('{"a":[true,null,"x"],"b":1}');
    expect(canonicalize({ b: 1, a: 2 })).toBe(canonicalize({ a: 2, b: 1 }));
  });
  it("refuses values JSON cannot carry", () => {
    expect(() => canonicalize({ a: NaN })).toThrow();
    expect(() => canonicalize(() => 1)).toThrow();
    expect(canonicalize({ a: undefined, b: 1 })).toBe('{"b":1}');
    expect(canonicalize(-0)).toBe("0");
  });
});
