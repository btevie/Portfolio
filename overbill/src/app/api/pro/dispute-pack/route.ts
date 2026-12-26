import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { disputePackHtml, REQUEST_LABEL, type DisputeKit, type DisputeRequest } from "@/lib/dispute-kit";
import { paywallOn, planAllows, verifyLicense } from "@/lib/license";
import { isMedicalPack } from "@/lib/pack-privacy";
import { makeLimiter } from "@/lib/rate-window";
import { appOrigin, clientIp } from "@/server/http";

/**
 * Builds the printable dispute pack. This is the one paid feature the server really enforces: the file is made here, so changing
 * the browser code does not unlock it. Nothing received is stored or logged.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BODY = 200_000;
// One allowance per caller, so one script cannot use up everyone's. Without a trusted proxy all callers count as one.
const limiters = new Map<string, ReturnType<typeof makeLimiter>>();
function allow(ip: string) {
  if (limiters.size > 5_000) limiters.delete(limiters.keys().next().value!); // the oldest caller, never everyone's count at once
  let l = limiters.get(ip);
  if (!l) limiters.set(ip, (l = makeLimiter(60, 60_000)));
  return l();
}

const s = (max = 2_000) => z.string().max(max);
const list = <T extends z.ZodType>(item: T) => z.array(item).max(500);
const pairs = list(z.tuple([s(), s()]));
const Body = z.strictObject({
  key: s(2_048),
  invoice: z.strictObject({ number: s(), vendorName: s(), currency: z.string().regex(/^[A-Z]{3}$/), total: s(40) }),
  finding: z.strictObject({ amountAtRisk: s(40), confidence: s(40) }),
  // The kit's other fields are not printed, so they are dropped rather than refused.
  kit: z.object({
    request: z.enum(Object.keys(REQUEST_LABEL) as [DisputeRequest, ...DisputeRequest[]]),
    rule: s(200), why: s(10_000), uncertainty: s(10_000), confirmed: z.boolean(),
    invoiceFacts: pairs, calculation: pairs, evidence: list(s()),
    lines: list(z.object({ description: s(), quantity: s(), unitPrice: s(), total: s(), kind: z.enum(["item", "fee"]) })),
    citations: list(z.object({ label: s(), detail: s(10_000) })),
  }),
  source: z.strictObject({ sha256: z.string().regex(/^[0-9a-f]{64}$/i), ingestedAt: s(40) }).optional(),
  message: s(20_000),
  redact: z.boolean(),
  terms: list(s(500)),
});

const reply = (status: number, body: Record<string, unknown>) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });

async function readCapped(req: NextRequest): Promise<string | null> {
  const reader = req.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = []; let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return Buffer.concat(chunks).toString("utf8");
    size += value.byteLength;
    if (size > MAX_BODY) { await reader.cancel(); return null; }
    chunks.push(value);
  }
}

export async function POST(req: NextRequest) {
  // Same-origin only, and a header a plain HTML form cannot send.
  const origin = req.headers.get("origin"), site = req.headers.get("sec-fetch-site");
  // With a public address configured, that is the origin: a proxy may have rewritten Host. Without one, Host is all there is.
  let sameHost = false;
  try { sameHost = !!origin && (process.env.OVERBILL_PUBLIC_URL ? origin === appOrigin(req) : new URL(origin).host === req.headers.get("host")); } catch { /* refused below */ }
  if (!sameHost || (site && site !== "same-origin") || req.headers.get("x-overbill-csrf") !== "1") return reply(403, { error: "Request refused." });
  if (!(req.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) return reply(415, { error: "Unsupported content type." });
  if (!allow(clientIp(req)).ok) return reply(429, { error: "Too many requests. Try again shortly." });
  const raw = await readCapped(req);
  if (raw === null) return reply(413, { error: "That pack is too large." });
  let parsed: z.infer<typeof Body>;
  try { parsed = Body.parse(JSON.parse(raw)); } catch { return reply(400, { error: "Invalid request." }); }
  const { key, invoice, finding, kit, message, redact, terms, source } = parsed;
  // The page never sends a medical bill. Refused here too, so no other caller can.
  if (isMedicalPack(false, [invoice, kit, message])) return reply(422, { error: "Medical bills are not accepted by the server." });
  if (paywallOn()) {
    const lic = await verifyLicense(key);
    if (!lic.ok || !planAllows(lic.license.plan, "dispute-pack")) return reply(402, { error: "The dispute pack is part of Premium. Add a valid licence key in Settings." });
  }
  try {
    const html = disputePackHtml(invoice, finding as Parameters<typeof disputePackHtml>[1], kit as unknown as DisputeKit, message, new Date(), { redact, terms, source });
    return reply(200, { html });
  } catch { return reply(400, { error: "The pack could not be made from that invoice." }); }
}
