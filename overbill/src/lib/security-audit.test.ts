import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { NextRequest } from "next/server";
import nextConfig from "../../next.config";
import { proxy } from "../proxy";
import { assertAiAllowed, AiBlocked, loopbackOllamaUrl } from "./extraction/ai-guard";
import { cleanText } from "./extraction/sanitize";
import { safeJsonParse } from "./safe-json";
import { parseStoredState } from "./data/validate-state";
import { safeCsvCell } from "./csv-safe";

const ROOT = join(__dirname, "..", "..");
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");

/** Source files the browser bundle or server can run (tests and generated OCR/PDF assets excluded). */
function sourceFiles(dir = join(ROOT, "src")): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) return sourceFiles(p);
    return /\.(ts|tsx)$/.test(n) && !/\.test\.|\.spec\./.test(n) ? [p] : [];
  });
}

describe("A1 secrets and environment hygiene", () => {
  const SECRET = /(sk-[A-Za-z0-9]{20,}|AIza[0-9A-Za-z_-]{35}|GOCSPX-[A-Za-z0-9_-]{10,}|-----BEGIN [A-Z ]*PRIVATE KEY|ghp_[A-Za-z0-9]{30,}|xox[bp]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16})/;
  it("no source, config or example file contains a recognisable secret", () => {
    for (const f of [...sourceFiles(), join(ROOT, "next.config.ts"), join(ROOT, ".env.example"), join(ROOT, "package.json")]) expect(readFileSync(f, "utf8"), f).not.toMatch(SECRET);
  });
  it("only the OAuth client id, the checkout link, the seller's payment details, the bot-check site key, the passkey domain and feature switches are public env variables", () => {
    const used = new Set(sourceFiles().flatMap((f) => [...readFileSync(f, "utf8").matchAll(/NEXT_PUBLIC_[A-Z0-9_]+/g)].map((m) => m[0])));
    expect([...used].sort()).toEqual(["NEXT_PUBLIC_APP_VERSION", "NEXT_PUBLIC_BANK_DETAILS", "NEXT_PUBLIC_CHECKOUT_URL", "NEXT_PUBLIC_GOOGLE_CLIENT_ID", "NEXT_PUBLIC_OVERBILL_FUNNEL", "NEXT_PUBLIC_OVERBILL_MOCK_EXTRACTION", "NEXT_PUBLIC_OVERBILL_RP_ID", "NEXT_PUBLIC_PAYPAL_ME", "NEXT_PUBLIC_PAYWALL", "NEXT_PUBLIC_SELLER_EMAIL", "NEXT_PUBLIC_TURNSTILE_SITE_KEY"]);
    expect(read(".env.example")).toMatch(/NEXT_PUBLIC_GOOGLE_CLIENT_ID=\s*$/m); // the example never carries a value
  });
  it(".gitignore blocks env files, keys, certificates and local backup dumps", () => {
    const g = read(".gitignore").split("\n").map((l) => l.trim());
    for (const rule of [".env*", "*.pem", "*.key", "*.p12", "overbill-backup*", "*.encrypted.json"]) expect(g, rule).toContain(rule);
  });
  it("git tracks no env file, key or backup", () => {
    let files = "";
    try { files = execFileSync("git", ["ls-files"], { cwd: ROOT, encoding: "utf8" }); } catch { return; } // not a git checkout (a packaged copy): nothing to check
    expect(files.split("\n").filter((f) => /(^|\/)\.env(\.|$)(?!example)|\.pem$|\.key$|\.p12$|overbill-backup|\.encrypted\.json$/.test(f) && !f.endsWith(".env.example"))).toEqual([]);
  });
  it("source maps and the framework banner are off", () => {
    expect(nextConfig.productionBrowserSourceMaps).toBe(false);
    expect(nextConfig.poweredByHeader).toBe(false);
  });
});

describe("A2 supply chain", () => {
  it(".npmrc blocks install scripts", () => { expect(read(".npmrc")).toMatch(/^ignore-scripts=true$/m); });
  it("every dependency is on the reviewed list (a new or misspelled name fails here)", () => {
    const pkg = JSON.parse(read("package.json")) as { dependencies: Record<string, string> };
    expect(Object.keys(pkg.dependencies).sort()).toEqual([
      "@base-ui/react", "@simplewebauthn/browser", "@simplewebauthn/server", "@tesseract.js-data/eng", "class-variance-authority", "clsx", "decimal.js", "framer-motion", "lucide-react", "next", "openai", "papaparse",
      "pdfjs-dist", "qrcode-generator", "react", "react-dom", "recharts", "tailwind-merge", "tesseract.js", "tw-animate-css", "zod",
    ]);
  });
  it("dependencies use ranges that cannot pull a URL, git or file source", () => {
    const pkg = JSON.parse(read("package.json")) as { dependencies: Record<string, string>; devDependencies: Record<string, string> };
    for (const [n, v] of Object.entries({ ...pkg.dependencies, ...pkg.devDependencies })) expect(v, n).toMatch(/^[\^~]?\d[\w.\-+]*$|^\^?\d+$|^[\^~]?\d+(\.\d+)*$/);
  });
});

describe("A3 fail-closed input", () => {
  it("garbage, wrong types and hostile keys never become state", () => {
    for (const bad of [null, undefined, 42, "x", [], {}, { invoices: "no" }, { version: 1, invoices: [{ id: 1 }] }]) {
      const r = parseStoredState(typeof bad === "string" ? bad : JSON.stringify(bad ?? null));
      expect(r === null || r.state.invoices.length === 0, JSON.stringify(bad)).toBe(true);
    }
  });
  it("__proto__, constructor and prototype keys are dropped at every depth and nothing is polluted", () => {
    const o = safeJsonParse('{"a":{"__proto__":{"polluted":1},"constructor":{"prototype":{"polluted":1}},"ok":2}}') as { a: Record<string, unknown> };
    expect(o.a.ok).toBe(2);
    expect(Object.keys(o.a)).toEqual(["ok"]);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
  it("HTML and script tags are stripped from extracted text before it is stored", () => {
    expect(cleanText("<script>alert(1)</script>Acme <b>Ltd</b><img src=x onerror=alert(1)>", 100)).not.toMatch(/[<>]/);
    expect(cleanText("Acme‮gnirts​x", 100)).toBe("Acmegnirtsx");
    expect(cleanText("Price < 5 and > 3", 100)).toBe("Price < 5 and > 3"); // maths is not markup
  });
  it("tag stripping stays fast on hostile input", () => {
    const t = performance.now();
    cleanText("<a".repeat(50_000), 1000); cleanText("<" + "x".repeat(100_000), 1000);
    expect(performance.now() - t).toBeLessThan(500);
  });
  it("CSV cells that start like formulas are neutralised", () => {
    for (const f of ["=HYPERLINK(\"http://x\")", "+1+1", "-2+3", "@SUM(A1)", "\t=1", "＝1+1"]) expect(safeCsvCell(f)).toMatch(/^"?'/);
    expect(safeCsvCell("-12.50")).toBe("-12.50");
  });
});

describe("A4 cryptography and randomness", () => {
  it("source never uses Math.random", () => { for (const f of sourceFiles()) expect(readFileSync(f, "utf8"), f).not.toMatch(/Math\.random\s*\(/); });
  it("keys are non-extractable, PBKDF2 uses at least 600,000 rounds, IVs are 96-bit random", () => {
    const keyStore = read("src/lib/crypto/key-store.ts"), vault = read("src/lib/vault.ts"), auth = read("src/lib/local-auth.ts");
    expect(keyStore).toMatch(/false,\s*\["encrypt", "decrypt"\]/); // extractable: false
    expect(keyStore).toMatch(/getRandomValues\(new Uint8Array\(12\)\)/);
    expect(vault).toMatch(/ITERATIONS = 600_000/);
    expect(auth).toMatch(/ITER = 600_000/);
    expect(vault).toMatch(/randomBytes\(16\)/);
  });
  it("a lock in one tab reaches the others", () => { expect(read("src/components/lock-gate.tsx")).toMatch(/new BroadcastChannel\(/); });
  it("no password is written to a log or to storage in the clear", () => {
    for (const f of sourceFiles()) { const s = readFileSync(f, "utf8"); expect(s, f).not.toMatch(/console\.(log|info|warn|error)\([^)]*(password|passphrase|\bpw\b)/i); }
    expect(read("src/lib/local-auth.ts")).not.toMatch(/setItem\([^)]*\bpw\b[^)]*\)/);
  });
});

describe("A5 headers, CSP and egress", () => {
  const csp = (() => {
    const res = proxy(new NextRequest("http://localhost:3000/dashboard"));
    return Object.fromEntries((res.headers.get("content-security-policy") ?? "").split(";").map((d) => d.trim()).filter(Boolean).map((d) => [d.split(" ")[0], d.split(" ").slice(1)]));
  })();
  it("CSP locks defaults, objects, framing, base and forms", () => {
    expect(csp["default-src"]).toEqual(["'self'"]);
    expect(csp["object-src"]).toEqual(["'none'"]);
    expect(csp["frame-ancestors"]).toEqual(["'none'"]);
    expect(csp["base-uri"]).toEqual(["'self'"]);
    expect(csp["form-action"]).toEqual(["'self'"]);
    expect(csp["script-src"]?.join(" ")).toMatch(/'nonce-[^']+'/);
    expect(csp["script-src"]).not.toContain("'unsafe-inline'");
  });
  it("the only network targets are this site and Ollama on this computer", () => {
    const connect = (csp["connect-src"] ?? []).filter((s) => /^https?:/.test(s) && !/accounts\.google\.com/.test(s));
    for (const c of connect) expect(loopbackOllamaUrl(c), c).not.toBeNull();
  });
  it("responses are never cached", () => { expect(proxy(new NextRequest("http://localhost:3000/")).headers.get("cache-control")).toMatch(/no-store/); });
  it("static security headers are set on every route", async () => {
    const rules = await nextConfig.headers!();
    const h = Object.fromEntries(rules.find((r) => r.headers.some((x) => x.key === "X-Frame-Options" && x.value === "DENY"))!.headers.map((x) => [x.key.toLowerCase(), x.value]));
    expect(h["x-frame-options"]).toBe("DENY");
    expect(h["x-content-type-options"]).toBe("nosniff");
    expect(h["referrer-policy"]).toBe("no-referrer");
    expect(h["cross-origin-opener-policy"]).toBe("same-origin");
    expect(h["strict-transport-security"]).toMatch(/max-age=\d{8,}/);
    for (const f of ["microphone=()", "geolocation=()", "payment=()", "usb=()", "display-capture=()"]) expect(h["permissions-policy"], f).toContain(f);
  });
  it("browser code never fetches a third-party URL", () => {
    for (const f of sourceFiles()) {
      const code = readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, ""); // comments may mention hostile URLs as examples
      for (const m of code.matchAll(/\bfetch\(\s*["'`](https?:\/\/[^"'`]+)/g)) {
        // Two exceptions, both server-only: the leaked-password range lookup (5 hash characters) and, when the owner switches it on, the bot check.
        if (f.endsWith("/src/server/breach.ts") && m[1].startsWith("https://api.pwnedpasswords.com/range/")) continue;
        if (f.endsWith("/src/server/bot.ts") && m[1] === "https://challenges.cloudflare.com/turnstile/v0/siteverify") continue;
        expect(loopbackOllamaUrl(m[1]), `${f}: ${m[1]}`).not.toBeNull();
      }
    }
  });
});

describe("A6 SSRF and medical-AI isolation", () => {
  it.each(["http://169.254.169.254/latest/meta-data", "http://localhost:11434.evil.test", "http://[::ffff:127.0.0.1]:11434", "gopher://localhost:11434", "http://localhost:11434\\@evil.test"])(
    "blocks %s", (u) => expect(loopbackOllamaUrl(u)).toBeNull());
  it("odd spellings of loopback are normalised to the real loopback address, never to anything else", () => {
    for (const u of ["http://2130706433:11434", "http://0x7f.0.0.1:11434", "http://localhost:11434/../../etc"]) {
      const r = loopbackOllamaUrl(u);
      if (r) { expect(["localhost", "127.0.0.1"]).toContain(r.hostname); expect(r.port).toBe("11434"); }
    }
  });
  it("a medical flag or medical wording stops any AI call, whatever the caller", () => {
    expect(() => assertAiAllowed({ medical: true, text: "hello" })).toThrow(AiBlocked);
    expect(() => assertAiAllowed({ text: "Eigen risico zorgverzekeraar DBC declaratie huisarts" })).toThrow(AiBlocked);
  });
  it("the AI endpoint is a fixed constant, never built from input", () => {
    const s = read("src/lib/extraction/ai/billAuditor.ts");
    expect(s).toMatch(/const OLLAMA_BASE = "http:\/\/localhost:11434\/v1"/);
    expect(s).toMatch(/assertAiAllowed\(\{ text: input/);
  });
  it("the AI route refuses medical text and non-local callers", async () => {
    const { POST } = await import("../app/api/ai-audit/route");
    const mk = (host: string, content: string) => new NextRequest(`http://${host}/api/ai-audit`, { method: "POST", headers: { host, "content-type": "application/json" }, body: JSON.stringify({ content }) });
    expect((await POST(mk("evil.example.com", "hello"))).status).toBe(403);
    expect((await POST(mk("localhost:3000", "Patient CPT 99213 Ziekenhuis eigen risico"))).status).toBe(422);
  });
});

describe("ai-audit health guard on descriptions", () => {
  it("refuses medical text that arrives only in the descriptions", async () => {
    const { POST } = await import("../app/api/ai-audit/route");
    const req = new NextRequest("http://localhost/api/ai-audit", { method: "POST", headers: { host: "localhost", "content-type": "application/json" }, body: JSON.stringify({ content: "Office supplies\nTotal: 10.00", descriptions: ["Patient: Jane Doe; Diagnosis: diabetes; CPT 99213"] }) });
    const res = await POST(req);
    expect(res.status).toBe(422);
  });
});
