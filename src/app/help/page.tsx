import type { Metadata } from "next";
import Link from "next/link";
import { PageShell } from "@/components/site/page-shell";

export const metadata: Metadata = { robots: { index: true, follow: true }, title: "Help" };

const FAQ: [string, string][] = [
  ["What files can I check?", "CSV files, pasted invoice text and PDFs with selectable text are read in your browser (PDF layout is matched by pattern, so check the figures). Photos and scanned PDFs use on-device text recognition (OCR), which can misread figures; confirm the highlighted fields before the audit runs. A file that cannot be opened is refused with a message; no example figures are filled in for your files."],
  ["Where does my data go?", "It is saved in this browser. The files you add are not kept. Making a dispute pack sends what is printed on it to our server, which builds it and does not save it. Medical bills are not sent."],
  ["What do “Likely error” and “Review needed” mean?", "Likely error means the evidence is strong, for example a duplicate or a sum that does not add up. Review needed means something looks unusual and is worth a look. Neither is confirmed until you decide."],
  ["A finding is wrong. What now?", "Open the invoice and choose “Dismiss, this is expected”. It stops counting toward the amounts at stake."],
  ["What if I clear my browser data?", "Everything is lost. Download a backup from Your data first, and restore it from the same page."],
  ["Does Overbill email vendors or pay bills?", "No. It never contacts vendors, banks or payment services. You copy a dispute note and send it yourself."],
  ["Does logging in protect my data?", "Signing up with a password encrypts your saved data on this device. Signing up with Google, online accounts, or using Overbill without signing up do not: turn on the lock in Settings. There is no password reset, so keep a backup."],
  ["Is it free?", "Finding problems is free. Pro is a one-time €29 key and Practice is €299 a year; the Pricing page shows whether they are on sale. Overbill takes no percentage of what you get back."],
  ["How do I report a problem?", "Write to support@overbill.app. Do not attach bills that hold private details."],
];

export default function Help() {
  return (
    <PageShell title="Help" intro="Short answers to the questions people ask first.">
      <div className="divide-y rounded-xl border">
        {FAQ.map(([q, a]) => (
          <details key={q} className="group px-5 py-1">
            <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-4 text-base font-semibold sm:text-lg">{q}<span aria-hidden className="text-xl text-muted-foreground transition-transform group-open:rotate-45">+</span></summary>
            <p className="pb-4 text-base leading-relaxed text-muted-foreground sm:text-lg">{a}</p>
          </details>
        ))}
      </div>
      <p className="text-base text-muted-foreground">Want the details of each check? Read <Link href="/how-it-works" className="font-semibold text-primary underline">how it works</Link>.</p>
    </PageShell>
  );
}
