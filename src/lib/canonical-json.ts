import { stripForbiddenKeys } from "./safe-json";

/**
 * Strict JSON for files that come from outside (encrypted backups). Unlike JSON.parse it REFUSES a document that repeats a key
 * inside one object (the later value would silently win, which lets a hostile file hide a second meaning), rejects anything
 * nested deeper than 64 levels, and drops prototype-steering keys. Throws on any problem.
 */
const MAX_DEPTH = 64;

export function parseJsonStrict(text: string): unknown {
  let i = 0;
  const fail = (m: string): never => { throw new SyntaxError(`Invalid JSON: ${m}`); };
  const ws = () => { while (i < text.length && (text[i] === " " || text[i] === "\n" || text[i] === "\r" || text[i] === "\t")) i++; };
  const str = (): string => {
    const start = i;
    i++; // opening quote
    while (i < text.length && text[i] !== '"') { if (text[i] === "\\") i++; i++; }
    if (text[i] !== '"') fail("unterminated string");
    i++;
    return JSON.parse(text.slice(start, i)) as string;
  };
  const value = (depth: number): void => {
    if (depth > MAX_DEPTH) fail("nested too deeply");
    ws();
    const c = text[i];
    if (c === "{") {
      i++; ws();
      const seen = new Set<string>();
      if (text[i] === "}") { i++; return; }
      for (;;) {
        ws();
        if (text[i] !== '"') fail("expected a key");
        const k = str();
        if (seen.has(k)) fail(`duplicate key "${k}"`);
        seen.add(k);
        ws(); if (text[i] !== ":") fail("expected ':'"); i++;
        value(depth + 1); ws();
        if (text[i] === ",") { i++; continue; }
        if (text[i] === "}") { i++; return; }
        fail("expected ',' or '}'");
      }
    } else if (c === "[") {
      i++; ws();
      if (text[i] === "]") { i++; return; }
      for (;;) {
        value(depth + 1); ws();
        if (text[i] === ",") { i++; continue; }
        if (text[i] === "]") { i++; return; }
        fail("expected ',' or ']'");
      }
    } else if (c === '"') str();
    else { const m = /^(?:-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null)/.exec(text.slice(i, i + 40)); if (!m) fail("unexpected token"); i += m![0].length; }
  };
  value(0); ws();
  if (i !== text.length) fail("extra data after the document");
  return stripForbiddenKeys(JSON.parse(text));
}

/**
 * Canonical JSON (RFC 8785 style): object keys sorted by UTF-16 code units, no whitespace, strings and numbers as JSON.stringify
 * writes them. The same value always gives the same text whatever order its keys were built in, so it can be hashed. Throws on
 * values JSON cannot carry faithfully (NaN, Infinity, undefined, functions, cycles, anything nested deeper than 64 levels).
 */
export function canonicalize(value: unknown, depth = 0): string {
  if (depth > MAX_DEPTH) throw new TypeError("Too deeply nested to canonicalize.");
  if (value === null) return "null";
  switch (typeof value) {
    case "boolean": return value ? "true" : "false";
    case "string": return JSON.stringify(value);
    case "number":
      if (!Number.isFinite(value)) throw new TypeError("Only finite numbers can be canonicalized.");
      return JSON.stringify(Object.is(value, -0) ? 0 : value);
    case "object": {
      if (Array.isArray(value)) return `[${value.map((v) => canonicalize(v, depth + 1)).join(",")}]`;
      const o = value as Record<string, unknown>;
      return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonicalize(o[k], depth + 1)}`).join(",")}}`;
    }
    default: throw new TypeError(`Cannot canonicalize a ${typeof value}.`);
  }
}

