import type { Metadata } from "next";
import { publicPage } from "@/lib/seo";
import Link from "next/link";
import { PageShell, Section } from "@/components/site/page-shell";

export const metadata: Metadata = { ...publicPage("/privacy"), title: "Privacy" };

const link = "font-semibold text-primary underline";

export default function Privacy() {
  return (
    <PageShell title="Privacy" intro="Your bills are read and saved in this browser. A few features use our server, and each is listed below.">
      <Section title="What stays in this browser">
        <p>Your invoices, vendors, recovery cases and profile are saved in this browser’s local storage, with copies in its built-in database and short-term undo copies.</p>
        <ul>
          <li><strong>Saved:</strong> the details read from a bill (vendor, number, dates, lines, amounts), your decisions, notes, vendor replies you add to a case, your profile picture, licence key and settings.</li>
          <li><strong>If you choose a backup file:</strong> Overbill also writes your data to that file, where you put it.</li>
        </ul>
      </Section>
      <Section title="What is read, then thrown away">
        <p>The files you add are not kept. This covers PDFs, photos, scans, emails, ZIP and XML files, pasted text, bill CSVs and bank statement CSVs. They are read in your browser, including the text recognition for photos, and only the extracted details are saved. A bank statement itself is never saved or uploaded.</p>
      </Section>
      <Section title="What goes to our server">
        <ul>
          <li><strong>Dispute pack:</strong> what is printed on it (vendor, invoice number, amounts, the lines, your message and the original draft), your licence key if you have one and, if you hide names, the words to hide. The server builds the file, sends it back and does not save it. <strong>Medical bills are not sent:</strong> their pack is built in your browser.</li>
          <li><strong>Vendor address lookup:</strong> only when you press the button, the vendor’s name is sent to find its dispute address. It is not saved. It is not offered for medical bills.</li>
          <li><strong>Leaked password check:</strong> when you choose a password, the first 5 characters of its SHA-1 fingerprint go through this app to Have I Been Pwned. The password itself is not sent. If the check cannot be reached, sign-up carries on.</li>
          <li><strong>Bills by email,</strong> only if you use it (see below).</li>
          <li><strong>Online accounts,</strong> only if they are switched on (see below).</li>
        </ul>
      </Section>
      <Section title="Scanning with your phone">
        <p>The QR code connects your phone to this browser directly over your local network (WebRTC). Photos go from the phone to the browser and are not uploaded or relayed by any server. The phone loads the camera page from the same app address.</p>
      </Section>
      <Section title="Optional AI on your own computer">
        <p>Off by default. If you switch on the local AI reader in Settings, CSV files and pasted text are first given to an AI model (Ollama) running on this same computer. The separate “AI second opinion” sends a bill’s line items to Ollama on this computer, only when you ask. Neither one sends anything to the internet or is used for medical documents. Recognition can miss a medical bill, so mark those yourself.</p>
      </Section>
      <Section title="Profile and passwords">
        <p>Unless online accounts are switched on, Sign up and Log in use a <strong>local profile</strong> saved in this browser. It is not an online account. To check your password at log in, the browser keeps a salted fingerprint of it, never the password.</p>
        <p><strong>A password encrypts your data when it includes a medical bill</strong> (AES-256-GCM, at sign-up or your next log-in), and the app then asks for it again after a reload or a while away. <strong>There is no reset:</strong> a forgotten password means the data cannot be opened.</p>
        <p>Otherwise (no medical bill, no sign-up, Google sign-up or online accounts), saved data is <strong>not encrypted</strong> unless you turn on <strong>Lock</strong> in Settings (passphrase or passkey). Until then anyone who can use this browser profile can read it, and so can browser extensions you have installed. A lock password cannot be reset either.</p>
      </Section>
      <Section title="Online accounts (switched off by default)">
        <p>Whoever runs this site can switch on accounts on its server. The server then stores your name, email and a one-way hash of your password, and, if you set them up, the secret for your authenticator app, your recovery codes (as hashes), the public part of your passkeys and the link to your Google sign-in. It sets sign-in cookies and keeps a security log of sign-ins with part of your network address. It may email you a confirmation or password-reset link through the site’s mail service. <strong>Your bills are not stored on the server</strong>, apart from bills you choose to have emailed or fetched from Gmail, which wait there briefly (see “Bills by email” below).</p>
      </Section>
      <Section title="Bills by email (only if you use it)">
        <p>With online accounts, you can get a private address and forward bills to it, or connect Gmail. A bill that arrives waits on the server, encrypted, for at most 14 days. When you press “Check them for errors” it moves onto your device and the server copy is deleted. The server also keeps a short note of which messages it has already offered, with no bill content, for 120 days, so the same bill is not offered twice. <strong>Bills that look medical are never kept on the server;</strong> you only see a note that one was skipped. The check reads the sender, subject, file name and message text, not the inside of a PDF or picture, so it can miss one. Mail sent to an address you have replaced is dropped.</p>
        <p>Connecting Gmail gives Overbill read-only access. Nothing is read until you press “Scan Gmail now”. Overbill then asks Gmail only for messages with a bill-like attachment and bill-like words, never sent mail, drafts, spam or trash, and keeps only the attachments, not the emails. The access token is stored encrypted. “Disconnect and revoke” removes it here and at Google, and you can also remove it at myaccount.google.com/permissions.</p>
      </Section>
      <Section title="If you buy a key">
        <p>You pay through PayPal or your bank, and email us the receipt. We then hold your name, email address, the payment details shown on the receipt and the key we made for you. We use them to send the key, handle refunds and keep the accounts the law asks for. PayPal, your bank and our email service handle them under their own notices. Records are kept for seven years, then deleted.</p>
      </Section>
      <Section title="Sign in with Google (only if switched on)">
        <p>The page then loads Google’s sign-in script, so Google learns that you visited. Without online accounts, Google’s answer only fills in your local profile with your name, email and picture, which is loaded from Google’s servers. With online accounts, it can only sign in to an account you linked first; the server keeps Google’s ID for you, not the email in Google’s reply. Your bills are never sent to Google.</p>
      </Section>
      <Section title="Third parties">
        <p>Overbill has no advertising or tracking scripts. If the person running this site switches it on, the app sends four anonymous step names (landed, dropped a file, saw a result, copied a note) to count how many visits reach each step. Each is sent once per visit and stores only a day and a number: no cookie, IP address, account, device detail or bill content. It is skipped if your browser sends Do Not Track or Global Privacy Control. Overbill never contacts your vendors, banks or payment services. If online sign-up has a bot check switched on, the sign-up page loads Cloudflare Turnstile, so Cloudflare sees that visit. Your bills are not used to train any AI model or sent to any public AI service.</p>
      </Section>
      <Section title="Deleting and losing data">
        <p>Delete single bills in the app, or erase everything from <Link href="/data" className={link}>Your data</Link>. If you clear your browser data, everything saved here is lost and nobody can recover it for you, so make a backup first.</p>
      </Section>
      <Section title="Questions">
        <p>Write to privacy@overbill.app. Who runs Overbill is set out in the <Link href="/terms" className={link}>Terms</Link>.</p>
      </Section>
    </PageShell>
  );
}
