import { NextRequest, NextResponse } from "next/server";
import { aiEnrich } from "@/lib/extraction/ai/billAuditor";
import { ollamaFetch } from "@/lib/extraction/ollama-fetch";
import { looksHealthRelated } from "@/lib/extraction/ai/health-screen";
import { safeJsonParse } from "@/lib/safe-json";
import { timingSafeEqualStrings } from "@/lib/crypto/constant-time";
import { CLOUD_REFUSAL, DEFAULT_MODEL, NOT_INSTALLED, isCloudModel, isInstalled, modelName, readTags, runsRemotely, type OllamaTag } from "@/lib/extraction/model-name";
import { MAX_TEXT_CHARS } from "@/lib/extraction/types";
import { makeLimiter } from "@/lib/rate-window";
import { requireFull } from "@/server/auth";

/** The local AI reader is slow and heavy: 20 bills a minute is far more than a person sends, and stops a runaway loop. */
const allow = makeLimiter(20, 60_000);

/**
 * Local-only AI reading. It calls an Ollama model on this same computer. If the app is ever served from somewhere else
 * (a remote host), "localhost" would be that host and not the person's own machine, so every request is refused unless
 * the app itself is being opened on localhost.
 */
const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;
/** A forged Host header must not be enough: also off in production unless the owner opts in, and never behind a proxy. */
const ENABLED = process.env.NODE_ENV !== "production" || process.env.OVERBILL_LOCAL_AI === "1";
const MAX_BODY_BYTES = 200_000;
const isLocal = (req: NextRequest) => {
  if (!ENABLED || !LOCAL_HOST.test(req.headers.get("host") ?? "")) return false;
  // Next's own dev server adds loopback forwarding headers; anything else means a proxy or a remote caller.
  const fwdFor = req.headers.get("x-forwarded-for"), fwdHost = req.headers.get("x-forwarded-host");
  if (fwdFor && !/^(::1|127\.0\.0\.1|::ffff:127\.0\.0\.1)$/.test(fwdFor.trim())) return false;
  if (fwdHost && !LOCAL_HOST.test(fwdHost)) return false;
  if (req.headers.get("forwarded")) return false;
  // Block cross-site requests (CSRF): a browser always sends Origin on cross-origin POSTs, and Fetch-Metadata says if it is cross-site.
  const origin = req.headers.get("origin");
  if (origin) { try { if (!LOCAL_HOST.test(new URL(origin).host)) return false; } catch { return false; } }
  const site = req.headers.get("sec-fetch-site");
  return !site || site === "same-origin" || site === "none";
};
/** Optional per-process secret: when OVERBILL_AI_TOKEN is set on the server, callers must present it in x-overbill-token. */
const tokenOk = (req: NextRequest) => {
  const want = process.env.OVERBILL_AI_TOKEN;
  return !want || timingSafeEqualStrings(req.headers.get("x-overbill-token") ?? "", want);
};
const refuse = () => NextResponse.json({ ok: false, error: "The local AI reader only works when Overbill is opened on this computer (localhost).", message: "Only available when Overbill runs on this computer." }, { status: 403 });
/** With server login on, the proxy only sees that a session cookie exists, so the session itself is checked here. */
const signedOut = (req: NextRequest) => process.env.OVERBILL_SERVER_AUTH === "1" && !requireFull(req);
const signInFirst = () => NextResponse.json({ ok: false, error: "Sign in first.", message: "Sign in first." }, { status: 401 });

async function readCapped(req: NextRequest, max: number): Promise<string | null> {
  const reader = req.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = []; let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) { await reader.cancel(); return null; }
    chunks.push(value);
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}

export async function GET(req: NextRequest) {
  if (!isLocal(req) || !tokenOk(req)) return refuse();
  if (signedOut(req)) return signInFirst();
  if (isCloudModel(req.nextUrl.searchParams.get("model") ?? "")) return NextResponse.json({ ok: false, message: CLOUD_REFUSAL });
  const model = modelName(req.nextUrl.searchParams.get("model")) ?? (process.env.OVERBILL_LOCAL_MODEL || DEFAULT_MODEL);
  try {
    const r = await ollamaFetch("http://localhost:11434/api/tags", {}, { timeoutMs: 2000 });
    const j = (await r.json()) as { models?: OllamaTag[] };
    if (runsRemotely(model, j.models)) return NextResponse.json({ ok: false, message: CLOUD_REFUSAL });
    const names = (j.models ?? []).map((m) => m.name);
    const has = names.some((n) => n === model || n === `${model}:latest`);
    return NextResponse.json({ ok: has, message: has ? `Ollama is running with ${model}.` : `Ollama is running, but ${model} is missing. Run: ollama pull ${model}${names.length ? `, or use an installed model: ${names.slice(0, 5).join(", ")}` : ""}` });
  } catch {
    return NextResponse.json({ ok: false, message: `Ollama isn't answering on this computer. Open it if installed; otherwise install it from ollama.com and run: ollama pull ${model}` });
  }
}

export async function POST(req: NextRequest) {
  if (!isLocal(req) || !tokenOk(req)) return refuse();
  if (signedOut(req)) return signInFirst();
  const rate = allow();
  if (!rate.ok) return NextResponse.json({ error: "Too many requests. Try again shortly." }, { status: 429, headers: { "Retry-After": String(rate.retryAfter) } });
  if (!(req.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) return NextResponse.json({ error: "Unsupported content type." }, { status: 415 });
  // Refuse a huge body before reading it: req.json() would buffer all of it first.
  if (Number(req.headers.get("content-length") ?? 0) > MAX_BODY_BYTES) return NextResponse.json({ error: "That request is too large for the AI reader." }, { status: 413 });
  try {
    // The Content-Length header can be absent or false, so the limit is enforced while the body is read.
    const raw = await readCapped(req, MAX_BODY_BYTES);
    if (raw === null) return NextResponse.json({ error: "That request is too large for the AI reader." }, { status: 413 });
    const { content, model, descriptions } = safeJsonParse(raw) as { content?: unknown; model?: unknown; descriptions?: unknown };
    if (typeof content !== "string" || !content.trim()) return NextResponse.json({ error: "No bill content provided." }, { status: 400 });
    if (content.length > MAX_TEXT_CHARS) return NextResponse.json({ error: "That text is too long for the AI reader." }, { status: 413 });
    // Health documents are excluded until a GDPR/HIPAA review is done: checked again here so no caller can bypass the page.
    if (looksHealthRelated(content)) return NextResponse.json({ error: "Medical documents are not read by the AI reader." }, { status: 422 });
    const lines = Array.isArray(descriptions) ? descriptions.filter((d): d is string => typeof d === "string").slice(0, 200).map((d) => d.slice(0, 300)) : [];
    if (lines.some((d) => looksHealthRelated(d))) return NextResponse.json({ error: "Medical documents are not read by the AI reader." }, { status: 422 });
    const chosen = typeof model === "string" && isCloudModel(model) ? model : (modelName(model) ?? (process.env.OVERBILL_LOCAL_MODEL || DEFAULT_MODEL));
    if (isCloudModel(chosen)) return NextResponse.json({ error: CLOUD_REFUSAL }, { status: 422 });
    // Checked before any bill text is sent. If the list cannot be read, nothing is sent.
    const tags = await readTags(await ollamaFetch("http://localhost:11434/api/tags", {}, { timeoutMs: 2000 }));
    if (runsRemotely(chosen, tags)) return NextResponse.json({ error: CLOUD_REFUSAL }, { status: 422 });
    if (!isInstalled(chosen, tags)) return NextResponse.json({ error: NOT_INSTALLED }, { status: 422 });
    // The model never reads or returns an amount: it rewords descriptions and proposes rules, and both are checked before they leave this route.
    return NextResponse.json(await aiEnrich(content, lines, { model: chosen }));
  } catch (err) {
    console.error("AI extraction failed", err instanceof Error ? err.name : "error");
    return NextResponse.json({ error: "Couldn't reach the local AI (Ollama). Is it running with your chosen model?" }, { status: 502 });
  }
}
