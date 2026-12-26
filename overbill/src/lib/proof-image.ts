import { RULESET_VERSION } from "./export-pack";
import { canonical } from "./state-ledger";
import { sha256Sync } from "./tamper-log";
import { isMedicalPack } from "./pack-privacy";
import { maskText, matcher, privateTerms } from "./redact";
import type { AppState, AuditFinding, Invoice } from "./types";

/** Everything that will be drawn on a proof card, already masked. The drawing code gets nothing else, so it cannot leak anything else. */
export interface ProofCardModel { /** The rule that raised it, and the rule set version, so the card can be traced to the exact check. */ ruleId: string; rulesetVersion: string; /** SHA-256 of exactly the figures drawn on the card (after masking). A changed card has a different digest. */ digest: string; vendor: string; reference: string; title: string; expected: string; billed: string; difference: string; medical: boolean }

export function proofCardModel(state: AppState, inv: Invoice, f: AuditFinding, opts: { showNumber: boolean }): ProofCardModel {
  const medical = isMedicalPack(Boolean(inv.medical || state.medicalBills?.[inv.id]), [inv.vendorName, f.title, inv.lineItems.map((l) => l.description)]);
  // The vendor is the person this gets sent to, so their name stays; everything else that is recognisably private goes.
  const terms = privateTerms(state).filter((t) => !(opts.showNumber && t === inv.number.trim()));
  const res = matcher(terms);
  const clean = (s: string) => maskText(s, res);
  const figure = (s: string) => (s && s !== "—" ? clean(s) : "—");
  const shown = { vendor: medical ? "Provider hidden" : clean(inv.vendorName), reference: opts.showNumber && !medical ? `Invoice ${inv.number}` : "Invoice number hidden", title: medical ? "A charge on this bill needs checking" : clean(f.title), expected: figure(f.expected), billed: figure(f.actual), difference: figure(f.difference) };
  const digest = sha256Sync(canonical({ ruleId: f.ruleId, rulesetVersion: RULESET_VERSION, ...shown }));
  return {
    ruleId: f.ruleId, rulesetVersion: RULESET_VERSION, digest,
    vendor: medical ? "Provider hidden" : clean(inv.vendorName),
    reference: opts.showNumber && !medical ? `Invoice ${inv.number}` : "Invoice number hidden",
    title: medical ? "A charge on this bill needs checking" : clean(f.title),
    expected: figure(f.expected), billed: figure(f.actual), difference: figure(f.difference),
    medical,
  };
}

const W = 1200, PAD = 64;

function wrap(ctx: CanvasRenderingContext2D, text: string, width: number, maxLines: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const next = line ? `${line} ${word}` : word;
    if (line && ctx.measureText(next).width > width) { lines.push(line); line = word; } else line = next;
  }
  if (line) lines.push(line);
  if (lines.length > maxLines) { lines.length = maxLines; lines[maxLines - 1] += " …"; }
  return lines;
}

/** Draws the card. Fixed light colours on purpose: it is pasted into someone else's email, whatever theme this app is in. */
export function drawProofCard(canvas: HTMLCanvasElement, m: ProofCardModel): void {
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This browser cannot draw the image.");
  const font = (px: number, weight = 400) => `${weight} ${px}px system-ui, -apple-system, "Segoe UI", sans-serif`;
  ctx.font = font(44, 650);
  const title = wrap(ctx, m.title, W - PAD * 2, 3);
  const H = 560 + title.length * 56;
  canvas.width = W; canvas.height = H;
  ctx.fillStyle = "#ffffff"; ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = "#d9e5db"; ctx.lineWidth = 2; ctx.strokeRect(1, 1, W - 2, H - 2);
  ctx.textBaseline = "top"; ctx.textAlign = "left";
  ctx.fillStyle = "#4b5d52"; ctx.font = font(28, 500);
  ctx.fillText(wrap(ctx, `${m.vendor}  ·  ${m.reference}`, W - PAD * 2, 1)[0] ?? "", PAD, PAD);
  ctx.fillStyle = "#17231c"; ctx.font = font(44, 650);
  let y = PAD + 60;
  for (const l of title) { ctx.fillText(l, PAD, y); y += 56; }
  y += 36;
  const cols = [["Expected", m.expected, "#f1f6f2", "#17231c"], ["Billed", m.billed, "#fdf0ec", "#8f2d17"], ["Difference", m.difference, "#fdf0ec", "#8f2d17"]] as const;
  const gap = 24, cw = (W - PAD * 2 - gap * 2) / 3;
  cols.forEach(([label, value, bg, fg], i) => {
    const x = PAD + i * (cw + gap);
    ctx.fillStyle = bg; ctx.beginPath(); ctx.roundRect(x, y, cw, 190, 24); ctx.fill();
    ctx.fillStyle = "#4b5d52"; ctx.font = font(26, 500); ctx.fillText(label, x + 28, y + 30);
    ctx.fillStyle = fg;
    let px = 52;
    do { ctx.font = font(px, 650); px -= 2; } while (ctx.measureText(value).width > cw - 56 && px > 22);
    ctx.fillText(value, x + 28, y + 92, cw - 56);
  });
  y += 190 + 48;
  ctx.fillStyle = "#4b5d52"; ctx.font = font(24);
  ctx.fillText("A possible discrepancy found by an automated check. Please confirm or explain the charge.", PAD, y, W - PAD * 2);
  ctx.fillText("Made with Overbill, on the sender's own device.", PAD, y + 38, W - PAD * 2);
  ctx.fillStyle = "#6b7c71"; ctx.font = font(20);
  ctx.fillText(`Rule ${m.ruleId} · ruleset ${m.rulesetVersion} · SHA-256 ${m.digest.slice(0, 16)}…`, PAD, y + 78, W - PAD * 2);
}
