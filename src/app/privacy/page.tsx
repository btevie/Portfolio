import type { Metadata } from "next";
import Link from "next/link";
import { PageShell, Section } from "@/components/site/page-shell";

export const metadata: Metadata = { title: "Privacy" };

export default function Privacy() {
  return (
    <PageShell title="Privacy" intro="What you enter is saved in this browser. Some features use our server.">
      <Section title="Where your data lives">
        <p>Your invoices, vendors, recovery cases and profile are saved in this browser’s local storage.</p>
        <p>Making a <strong>dispute pack</strong> sends what is printed on it (vendor, invoice number, amounts, the lines and your message), your licence key if you have one, and, if you hide names, the words to hide. The server builds the file, sends it back and does not save it. <strong>Medical bills are not sent:</strong> their pack is built in your browser.</p>
      </Section>
      <Section title="Optional local AI reader">
        <p>Off by default. If you switch it on in Settings, CSV files and pasted text are first given to an AI model (Ollama) running on this same computer, through this app’s own local address. It never goes to the internet or to Overbill, only works when the app is opened on your own computer, and is never used for medical documents.</p>
      </Section>
      <Section title="What is saved, and what is not">
        <ul>
          <li><strong>Saved:</strong> the details read from an invoice (vendor, number, dates, lines, amounts), your decisions, your notes and your settings.</li>
          <li><strong>Not saved:</strong> the files you add. CSV files and pasted text are read in your browser and then dropped.</li>
        </ul>
      </Section>
      <Section title="Encryption">
        <p>Unless you turn on the lock, or sign up with a password on this device without online sign-in or Google, the saved details are <strong>not encrypted</strong>. Anyone who can use this browser profile can read them, and so can browser extensions you have installed. Use a private device.</p>
      </Section>
      <Section title="If you clear your browser data">
        <p>Everything is lost. There is no copy anywhere else and nobody can recover it for you. Make a backup from <Link href="/data" className="font-semibold text-primary underline">Your data</Link> before you clear anything.</p>
      </Section>
      <Section title="Profile, log in and passwords">
        <p>Sign up and Log in set up or look up a <strong>local profile</strong> (name, email and an optional picture) saved in this browser. Unless this site has online sign-in switched on (see below), it is not an online account. When you choose a password, the first 5 characters of its SHA-1 fingerprint are sent through this app to Have I Been Pwned to check it against known leaks. The password itself is not sent, and if the check cannot be reached, sign-up carries on. Without online sign-in, <strong>signing up encrypts</strong> what is saved in this browser with your password (AES-256-GCM), and the app asks for it again after a reload or a while away. <strong>There is no reset</strong>: a forgotten password means the data cannot be opened. Without signing up, after signing up with Google, or with online sign-in, saved data is not encrypted unless you turn on the lock in Settings. Do not reuse a real password here.</p>
        <p>To actually encrypt your saved data, turn on <strong>Lock</strong> in Settings (passphrase or passkey). A lock password cannot be reset, because your bills are not stored anywhere else.</p>
      </Section>
      <Section title="If online sign-in is switched on">
        <p>This site can be set up with accounts on its server. The server then stores your name, email, a one-way hash of your password, and, if you set them up, the secret for your authenticator app and the public part of your passkeys. It keeps a security log of sign-ins that includes part of your network address. It may send account emails, such as a confirmation or password-reset link. Your bills are still saved in your browser, not on the server.</p>
      </Section>
      <Section title="AI training">
        <p>Your bills are not used to train any AI model. They are not sent to any public AI service.</p>
      </Section>
      <Section title="Deleting">
        <p>The files you add are not kept, so there is nothing to auto-delete. You can delete saved bills in the app, or erase everything from <Link href="/data" className="font-semibold text-primary underline">Your data</Link>.</p>
      </Section>
      <Section title="Third parties">
        <p>Overbill has no analytics, advertising or tracking scripts. It never contacts vendors, banks or payment services.</p>
        <p>The one exception is <strong>Sign in with Google</strong>, if it has been switched on for this site. Then signing in loads Google’s sign-in script (the page security policy is widened for Google only in that case), Google learns that you visited, and your Google picture is shown from Google’s servers. Your invoices are never sent.</p>
        <p>If online sign-in has a bot check switched on, the sign-up page also loads Cloudflare Turnstile, so Cloudflare sees that visit.</p>
      </Section>
    </PageShell>
  );
}
