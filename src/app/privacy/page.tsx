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
        <p>Off by default. If you switch it on in Settings, text of a bill the normal reader could not understand is sent to an AI model (Ollama) running on this same computer, through this app’s own local address. It never goes to the internet or to Overbill, only works when the app is opened on your own computer, and is never used for medical documents.</p>
      </Section>
      <Section title="What is saved, and what is not">
        <ul>
          <li><strong>Saved:</strong> the details read from an invoice (vendor, number, dates, lines, amounts), your decisions, your notes and your settings.</li>
          <li><strong>Not saved:</strong> the files you add. CSV files and pasted text are read in your browser and then dropped.</li>
        </ul>
      </Section>
      <Section title="Not encrypted">
        <p>The saved details are <strong>not encrypted</strong>. Anyone who can use this browser profile can read them, and so can browser extensions you have installed. Use a private device.</p>
      </Section>
      <Section title="If you clear your browser data">
        <p>Everything is lost. There is no copy anywhere else and nobody can recover it for you. Make a backup from <Link href="/data" className="font-semibold text-primary underline">Your data</Link> before you clear anything.</p>
      </Section>
      <Section title="Profile, log in and passwords">
        <p>Sign up and Log in set up or look up a <strong>local profile</strong> (name, email and an optional picture) saved in this browser. It is not an online account. When you choose a password, the first 5 characters of its SHA-1 fingerprint are sent through this app to Have I Been Pwned to check it against known leaks. The password itself is not sent, and if the check cannot be reached, sign-up carries on. <strong>Signing up encrypts</strong> what is saved in this browser with your password (AES-256-GCM), and the app asks for it again after a reload or a while away. <strong>There is no reset</strong>: a forgotten password means the data cannot be opened. Without signing up, saved data is not encrypted unless you turn on the lock in Settings. When you sign up, the first 5 characters of a fingerprint of your password are checked against a public list of leaked passwords (Have I Been Pwned); the password itself is never sent. Do not reuse a real password here.</p>
        <p>To actually encrypt your saved data, turn on <strong>Lock</strong> in Settings (passphrase or passkey). There is no password reset, because nothing is stored anywhere else.</p>
      </Section>
      <Section title="Third parties">
        <p>Overbill has no analytics, advertising or tracking scripts. It never contacts vendors, banks or payment services, and it does not send emails.</p>
        <p>The one exception is <strong>Sign in with Google</strong>, if it has been switched on for this site. Then signing in loads Google’s sign-in script (the page security policy is widened for Google only in that case), Google learns that you visited, and your Google picture is shown from Google’s servers. Your invoices are never sent.</p>
      </Section>
    </PageShell>
  );
}
