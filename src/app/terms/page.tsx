import type { Metadata } from "next";
import { publicPage } from "@/lib/seo";
import Link from "next/link";
import { PageShell, Section } from "@/components/site/page-shell";

export const metadata: Metadata = { ...publicPage("/terms"), title: "Terms" };

/** Who runs Overbill. Fill these in before launch: the page says it is a draft while any of them is empty. */
const OPERATOR = { legalName: "", registrationNumber: "", registeredAddress: "", noticeAddress: "" };
const draft = Object.values(OPERATOR).some((v) => !v.trim());
const orBlank = (v: string) => v.trim() || "[to be confirmed]";

export default function Terms() {
  return (
    <PageShell title="Terms of Service" intro="Please read these before using Overbill. Version 2.0, effective 14 December 2026.">
      {draft && <p role="note" className="rounded-lg border px-4 py-3 text-base">Draft: the operator’s details are not yet complete, so this version is not final.</p>}
      <Section title="Who we are">
        <p><strong>Operator:</strong> {orBlank(OPERATOR.legalName)}, trading as Overbill (“Overbill”, “we”, “us” or “our”)</p>
        <p><strong>Company/registration number:</strong> {orBlank(OPERATOR.registrationNumber)}</p>
        <p><strong>Registered address:</strong> {orBlank(OPERATOR.registeredAddress)}</p>
        <p><strong>Principal location:</strong> Hong Kong Special Administrative Region (“Hong Kong”)</p>
        <p><strong>Legal contact:</strong> support@overbill.app. <strong>Privacy contact:</strong> privacy@overbill.app</p>
        <p>These Terms govern your use of the Overbill application and related software, documentation, tools and features (the “Service”).</p>
      </Section>
      <Section title="1. Agreement and eligibility">
        <p>1.1 By accessing or using the Service, you agree to these Terms and our <Link href="/privacy" className="font-semibold text-primary underline">Privacy Policy</Link>. If you do not agree, do not use the Service.</p>
        <p>1.2 These Terms apply to you personally. If you use the Service for an organisation, you confirm that you are authorised to accept these Terms on its behalf; “you” then includes that organisation.</p>
        <p>1.3 You must be at least 18 years old, or the age of legal majority where you live, to use the Service.</p>
        <p>1.4 If documents conflict, the following order applies: mandatory law; checkout or order terms for the transaction they cover; the Privacy Policy for personal-data processing; then these Terms. Marketing statements do not amend these Terms.</p>
      </Section>
      <Section title="2. What Overbill does and does not do">
        <p>2.1 Overbill is a local-first administrative tool that helps you review bills, invoices, statements and recurring charges using information you provide, including contract or plan details you enter.</p>
        <p>2.2 Overbill is not a law firm, accountant, tax or financial adviser, medical billing advocate, insurer, bank or fiduciary. Its calculations, flags, explanations, estimates and draft messages are informational tools, not professional advice.</p>
        <p>2.3 A flag is a prompt to review a charge, not proof of an error, overcharge, contract breach or fraud. A difference may be explained by a valid price change, contract term, tax, adjustment, payment or extraction error. You are responsible for checking the source documents and deciding what to do.</p>
        <p>2.4 Amounts described as “possible overcharge”, “at stake” or similar are estimates based on the data and assumptions shown. They are not a prediction or promise that a vendor owes you money or will issue a refund or credit.</p>
        <p>2.5 Overbill prepares drafts and evidence summaries for you to review. It does not contact vendors, banks or insurers, send disputes, initiate chargebacks or negotiate on your behalf. Labels such as “send” or “share” refer to opening or preparing a message for you to send. You are responsible for checking and sending it.</p>
      </Section>
      <Section title="3. Documents, extraction and sample data">
        <p>3.1 CSV files, pasted text and text-layer PDFs are read on your device using deterministic pattern matching. If you switch on the optional local AI reader, CSV files and pasted text are first given to an AI model (Ollama) running on the same computer.</p>
        <p>3.2 Scanned documents and images use on-device optical character recognition. Recognition can misread digits, symbols or text. Check extracted information against the original document before relying on it.</p>
        <p>3.3 The Service may reject files it cannot parse. Sample or demonstration bills are fictional, labelled as examples and are not audits of your own bills. They are not used as your personal bill records or findings.</p>
        <p>3.4 If you choose to import a bank statement, it is processed locally like other source files. Overbill does not connect to your bank, initiate payments or collect your bank credentials.</p>
      </Section>
      <Section title="4. Local storage, server features, backups and security">
        <p>4.1 By default, bill and statement metadata, vendor history, decisions, notes and preferences are stored in local browser or application storage on your device. We do not receive a copy of that stored information except as described in Clauses 4.2, 4.3 and 7.1 and the Privacy Policy.</p>
        <p>4.2 When you make a dispute pack, the invoice details, findings, evidence and draft behind it (including the original draft, even if you edited it), your licence key if you have one and, if you hide names, the words to hide are sent to our server. The server hides the names, so it receives them first. It builds the file, returns it, and does not save or log what it received. Bills you mark as medical, or that Overbill recognises as health-related, are not sent: their pack is built on your device. Recognition can miss one, so mark medical bills yourself.</p>
        <p>4.3 If online accounts are switched on, our server stores your account and sign-in security details. Your bills are not stored there. When you choose a password, the first 5 characters of its SHA-1 fingerprint are sent through our server to Have I Been Pwned; the password is not sent to that service.</p>
        <p>4.4 Local storage can be lost if you clear browser data, uninstall the application, lose your device or experience device or storage failure. You are responsible for making and safely keeping backups using the Service’s data-export tools.</p>
        <p>4.5 You may enable local encryption with a password or passkey. Encryption and decryption occur on your device. We cannot reset that password or decrypt locked local storage for you.</p>
        <p>4.6 Files you upload are read on your device and are not kept. The details read from them are saved in this browser. If you sign up with a password, those details are encrypted with it. If you sign up with Google, or online accounts are switched on, they are not encrypted until you turn on the lock in settings.</p>
        <p>4.7 If you forget your password, nobody can recover your bills: we cannot reset it or decrypt your saved details. You accept this when you sign up with a password.</p>
        <p>4.8 You confirm that you have the rights, permissions and lawful basis needed to enter, process and store documents and personal information, including information about other people, in the Service.</p>
      </Section>
      <Section title="5. Plans, payment, refunds and cancellation">
        <p>5.1 As of the effective date, no paid plan is offered unless checkout is enabled. References to Pro or Practice are previews until checkout is available, you complete an order and we provide a licence key or subscription confirmation.</p>
        <p>5.2 <strong>Pro licence (EUR 29, one-time, when offered).</strong> A completed purchase grants you a personal, non-exclusive, non-transferable licence to use the Pro features. Licence keys are checked on your device and, once paid plans are on sale, again by our server when it builds a dispute pack. We do not use licence keys for telemetry. Keep your key secure. If you lose it, contact support@overbill.app with proof of purchase. Sharing, reselling or redistributing a key is not permitted.</p>
        <p>5.3 <strong>Practice subscription (EUR 299 per year, when offered).</strong> Practice is intended for accounting practices, bookkeepers and administrative offices. Unless checkout says otherwise, the subscription renews annually. Cancel before renewal by writing to support@overbill.app, or through a billing portal if checkout provides one. Cancellation stops future renewals; access continues through the paid period unless applicable law requires otherwise. We will notify you of price changes before they take effect.</p>
        <p>5.4 Prices are in EUR. Unless checkout states otherwise, prices exclude VAT, sales tax and similar taxes. Checkout will show the total payable, including applicable taxes, before you purchase.</p>
        <p>5.5 <strong>Fourteen-day refund guarantee.</strong> You may request a full refund of your initial purchase within 14 calendar days by emailing support@overbill.app with your receipt. This guarantee is additional to statutory rights. If you request immediate access to digital content, statutory withdrawal rights may end when access begins where the law allows; that does not remove this contractual refund guarantee unless checkout expressly states otherwise and the law permits it.</p>
        <p>5.6 Practice renewals are not refundable pro rata for a partial term unless required by law or stated at checkout. No contingency fee is charged: Overbill takes no percentage of a recovery, refund, credit or claimed saving.</p>
        <p>5.7 Payments are handled by the merchant of record or payment processor identified at checkout. Its terms apply to payment processing. We do not store full payment-card details.</p>
      </Section>
      <Section title="6. Ownership and acceptable use">
        <p>6.1 We or our licensors own the Service, software, interface, algorithms, design, trademarks and documentation. You retain ownership of documents and data you provide.</p>
        <p>6.2 You must not, except where applicable law permits: reverse-engineer or decompile the Service; resell, sublicense, rent or commercially redistribute access or licence keys; bypass security or cryptographic controls; upload malware or unlawful content; process data without authority; use the Service to harass, defraud or break the law; or infringe another person’s rights.</p>
        <p>6.3 Third-party and open-source components remain subject to their own licences. These Terms do not limit rights those licences grant you.</p>
      </Section>
      <Section title="7. Optional third-party services">
        <p>7.1 Optional features may involve Google sign-in, Have I Been Pwned, Cloudflare Turnstile, a payment processor, an optional authentication server, an email provider for account messages, or a local Ollama installation. The Privacy Policy describes the relevant data handling; a payment processor’s own notice applies at checkout.</p>
        <p>7.2 When you enable a third-party service, that provider’s terms and privacy policy may also apply. We are not responsible for services we do not control.</p>
        <p>7.3 The optional Ollama features run on your own computer through localhost; they are not a cloud AI service. The automatic reader is off by default, and a separate “AI second opinion” runs only when you ask for it. They are blocked for bills marked as medical and for text recognised as health-related. Recognition can miss some, so mark medical bills yourself.</p>
      </Section>
      <Section title="8. Availability and consumer rights">
        <p>8.1 To the maximum extent permitted by law, the Service is provided “as is” and “as available”. We do not promise that it will be uninterrupted, error-free or compatible with every device, browser or file format, or that its outputs will be accurate or complete.</p>
        <p>8.2 Nothing in these Terms excludes or limits a consumer right or remedy that cannot lawfully be excluded or limited. Mandatory consumer protections in Hong Kong, the EU/EEA, the UK or your place of residence continue to apply where relevant.</p>
      </Section>
      <Section title="9. Liability">
        <p>9.1 To the fullest extent permitted by Hong Kong law, including the Control of Exemption Clauses Ordinance (Cap. 71), we are not liable for indirect, incidental, special, punitive or consequential loss, including lost profits, business interruption, data loss, late-payment penalties, vendor disputes or an unrecovered claimed overcharge.</p>
        <p>9.2 Subject to Clause 9.3, our total aggregate liability arising under or in connection with these Terms will not exceed the greater of (a) the fees you paid us in the 12 months before the event giving rise to the claim, or (b) EUR 50.</p>
        <p>9.3 Nothing in these Terms excludes or limits liability for death or personal injury caused by negligence, fraud or fraudulent misrepresentation, gross negligence, wilful misconduct, or any liability that cannot lawfully be excluded or limited.</p>
        <p>9.4 If you use the Service for business purposes, you will indemnify Overbill against third-party claims, losses and reasonable expenses to the extent they arise from your breach of these Terms or unlawful processing of another person’s data. This clause does not apply to consumers where prohibited by law.</p>
      </Section>
      <Section title="10. Termination and changes">
        <p>10.1 These Terms apply for as long as you use the Service. You may stop at any time. Local data remains on your device until you delete it.</p>
        <p>10.2 We may suspend or end access for a material breach, security risk, unlawful use, non-payment or discontinuation of the Service. Where practicable, we will give notice.</p>
        <p>10.3 We may update these Terms. We will give reasonable advance notice of material changes. Changes take effect on the date stated in the notice. If you do not agree, stop using the Service before that date. Continued use after that date constitutes acceptance to the extent permitted by law.</p>
      </Section>
      <Section title="11. Governing law and disputes">
        <p>11.1 These Terms are governed by Hong Kong law, without regard to conflict-of-law rules.</p>
        <p>11.2 For business users, the courts of Hong Kong have exclusive jurisdiction.</p>
        <p>11.3 For consumers, this clause does not prevent proceedings in your local courts or limit mandatory consumer protections available where you live. Hong Kong courts have non-exclusive jurisdiction over consumer disputes.</p>
        <p>11.4 Before bringing a claim, you agree to contact support@overbill.app and make a good-faith effort to resolve it for 30 days, unless applicable law permits or requires you to act sooner.</p>
      </Section>
      <Section title="12. General terms">
        <p>12.1 If a provision is invalid or unenforceable, the remaining provisions continue in effect.</p>
        <p>12.2 These Terms, the Privacy Policy and applicable checkout or order terms form the agreement between you and Overbill about the Service.</p>
        <p>12.3 A failure to enforce a provision is not a waiver of the right to enforce it later.</p>
        <p>12.4 You may not assign these Terms without our consent. We may assign them to an affiliate or successor.</p>
        <p>12.5 We are not responsible for delay caused by events beyond our reasonable control.</p>
        <p>12.6 We may send legal notices to you by email or in-app notice. Send notices to us at support@overbill.app and, where required, {orBlank(OPERATOR.noticeAddress)}.</p>
        <p>12.7 No person other than you and Overbill has rights under these Terms, except where applicable law provides otherwise.</p>
        <p>12.8 Provisions that by their nature should continue after termination will survive termination.</p>
        <p>12.9 The English version controls. Translations are provided for convenience.</p>
      </Section>
      <Section title="13. Contact">
        <p>General and legal enquiries: support@overbill.app. Privacy enquiries: privacy@overbill.app. For the operator’s legal name, registration number and registered address, see “Who we are” at the top of this page.</p>
      </Section>
    </PageShell>
  );
}
