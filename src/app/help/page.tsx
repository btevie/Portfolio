import type { Metadata } from "next";
import { publicPage } from "@/lib/seo";
import Link from "next/link";
import { JsonLd } from "@/components/json-ld";
import { PageShell } from "@/components/site/page-shell";
import { accuracyScorecard } from "@/lib/quant/scorecard";

export const metadata: Metadata = { ...publicPage("/help"), title: "Help" };

const FAQ: [string, string][] = [
  ["What files can I check?", "CSV files, pasted invoice text and PDFs with selectable text are read in your browser (PDF layout is matched by pattern, so check the figures). Photos and scanned PDFs use on-device text recognition (OCR), which can misread figures; confirm the highlighted fields before the audit runs. A file that cannot be opened is refused with a message; no example figures are filled in for your files."],
  ["Does it work with my bank and my accounting software?", "Yes. Bank and card statements can be CSV, Excel, OFX, QBO, QIF, ISO 20022 camt XML or MT940, and are read on your device. Bills can go out as CSV, a calendar file for due dates, or a Xero or QuickBooks import file (Settings, Privacy and data). Xero and QuickBooks bill files can be dropped back in and are read without asking. Mobile wallets and QR payments (KBZPay, Wave, GCash, PayNow and similar) are recognised as a payment method, and kyat, taka, riel and kip are supported. Statement columns are understood in about 25 languages, including Thai, Burmese, Japanese, Chinese, Korean, Hindi, Arabic and Russian. Payment references with check digits (RF, Belgian OGM, Swiss QR, Finnish, Swedish OCR, Norwegian KID, Danish FIK, Brazilian boleto, Mexican CLABE) are checked, so a mistyped one is flagged before you pay. Your whole record can be saved as a plain JSON backup, so you are never locked in."],
  ["Where does my data go?", "It is saved in this browser. The files you add are not kept. Bills you email in or fetch from Gmail wait on our server first. Making a dispute pack sends what is printed on it to our server, which builds it and does not save it. Medical bills are not sent."],
  ["What do “Likely error” and “Review needed” mean?", "Likely error means the evidence is strong, for example a duplicate or a sum that does not add up. Review needed means something looks unusual and is worth a look. Neither is confirmed until you decide."],
  ["A finding is wrong. What now?", "Open the invoice and choose “Dismiss, this is expected”. It stops counting toward the amounts at stake."],
  ["What if I clear my browser data?", "Everything is lost. Download a backup from Your data first, and restore it from the same page."],
  ["Does Overbill email vendors or pay bills?", "No. It never contacts vendors, banks or payment services. You copy a dispute note and send it yourself."],
  ["Does logging in protect my data?", "Signing up with a password encrypts your saved data on this device. Signing up with Google, online accounts, or using Overbill without signing up do not: turn on the lock in Settings. There is no password reset, so keep a backup."],
  ["Is it free?", "Finding problems is free. Pro is a one-time €29 key and Practice is €299 a year; the Pricing page shows whether they are on sale. Overbill takes no percentage of what you get back."],
  ["How do I report a problem?", "Write to support@overbill.app. Do not attach bills that hold private details."],
];

const pct = (x: number) => `${Math.round(x * 1000) / 10}%`;

/** The built-in accuracy tests, in plain numbers. Said as what they are: generated bills with known errors. */
function Scorecard() {
  const s = accuracyScorecard();
  return (
    <section aria-labelledby="score-h" className="rounded-xl border p-5" data-testid="scorecard">
      <h2 id="score-h" className="text-lg font-semibold">How accurate are the checks?</h2>
      <p className="mt-1 text-base text-muted-foreground">We test the checks on generated bills where we planted the errors, so we know the right answer. This shows how the checks behave, not how they will do on your vendors: your own decisions adjust the odds you see on each finding.</p>
      <dl className="mt-3 grid gap-3 sm:grid-cols-3">
        <div><dt className="text-sm text-muted-foreground">Flagged bills that really had an error</dt><dd className="num text-2xl font-semibold">{pct(s.billPrecision)}</dd></div>
        <div><dt className="text-sm text-muted-foreground">Wrongly billed money on a flagged bill</dt><dd className="num text-2xl font-semibold">{pct(s.dollarCapture)}</dd></div>
        <div><dt className="text-sm text-muted-foreground">False alerts per 100 clean bills</dt><dd className="num text-2xl font-semibold">{s.falseAlertsPer100.steady} <span className="text-sm font-normal text-muted-foreground">steady vendors, {s.falseAlertsPer100.volatile} when prices swing</span></dd></div>
      </dl>
      <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-sm text-muted-foreground">{s.recall.map((r) => <li key={r.label}>{r.label}: <span className="num font-medium text-foreground">{pct(r.rate)}</span> caught</li>)}</ul>
    </section>
  );
}

export default function Help() {
  return (
    <PageShell title="Help" intro="Short answers to the questions people ask first.">
      <JsonLd id="ld-faq" data={{ "@context": "https://schema.org", "@type": "FAQPage", mainEntity: FAQ.map(([name, text]) => ({ "@type": "Question", name, acceptedAnswer: { "@type": "Answer", text } })) }} />
      <div className="space-y-4">
      <div className="divide-y rounded-xl border">
        {FAQ.map(([q, a]) => (
          <details key={q} className="group px-5 py-1">
            <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-4 text-base font-semibold sm:text-lg">{q}<span aria-hidden className="text-xl text-muted-foreground transition-transform group-open:rotate-45">+</span></summary>
            <p className="pb-4 text-base leading-relaxed text-muted-foreground sm:text-lg">{a}</p>
          </details>
        ))}
      </div>
      <Scorecard />
      </div>
      <p className="text-base text-muted-foreground">Want the details of each check? Read <Link href="/how-it-works" className="font-semibold text-primary underline">how it works</Link>.</p>
    </PageShell>
  );
}
