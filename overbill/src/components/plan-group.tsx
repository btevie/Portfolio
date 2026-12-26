"use client";

import Link from "next/link";
import { useState } from "react";
import { checkoutUrl, paywallOn, REASON_TEXT } from "@/lib/license";
import { activateLicense, markCheckoutStarted, removeLicense, useLicense } from "@/lib/license-store";
import { useSessionDraft } from "@/lib/use-session-draft";
import { Button, fieldClass } from "@/components/ui";
import { Group, Row } from "@/components/settings-parts";

const PLAN_NAME = { pro: "Premium", practice: "Practice" } as const;

/** Settings → Plan: shows the plan, takes a licence key. The key is checked on this device; nothing is sent anywhere. */
export function PlanGroup() {
  const lic = useLicense();
  const [key, setKey] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  // Pasted, then pulled away by a call or another app before pressing Unlock: the key is still there when the app comes back.
  const clearKeyDraft = useSessionDraft("licence-key", key, (x): x is string => typeof x === "string" && x.length < 4000, (k) => setKey(k), (k) => !k.trim());
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true);
    const r = await activateLicense(key.replace(/\s+/g, "")); // a key copied from an email often arrives wrapped across lines
    setBusy(false);
    if (r.ok) { setKey(""); setMsg(""); clearKeyDraft(); } else setMsg(REASON_TEXT[r.reason]);
  };
  return (
    <Group title="Plan" description="Overbill checks your key on this device. It never contacts a server or reports that you use it." onSubmit={lic ? undefined : submit}>
      <Row label="Your plan" hint={lic ? `${lic.name ? `Licensed to ${lic.name}. ` : ""}${lic.exp ? `Valid until ${lic.exp}.` : "No expiry."}` : paywallOn() ? "Free: finding problems is free. Mail and share buttons and the dispute pack are Premium." : "Everything is unlocked while Overbill is in early access."}>
        <span className="text-sm font-semibold">{lic ? PLAN_NAME[lic.plan] : "Free"}</span>
      </Row>
      {lic ? (
        <Row label="Remove key from this device" hint="You can paste it in again later."><Button onClick={removeLicense}>Remove key</Button></Row>
      ) : (
        <Row label="Licence key" htmlFor="license-key" hint={msg || "Starts with OB1."}>
          <div className="flex w-full gap-2 sm:w-80">
            <input id="license-key" value={key} onChange={(e) => { setKey(e.target.value); setMsg(""); }} autoComplete="off" spellCheck={false} aria-invalid={!!msg} className={fieldClass} placeholder="OB1.…" />
            <Button type="submit" variant="primary" disabled={!key.trim() || busy}>Unlock</Button>
          </div>
        </Row>
      )}
      {!lic && <Row label="Don’t have a key?"><Link href={checkoutUrl()} onClick={() => markCheckoutStarted()} className="text-sm font-semibold text-primary hover:underline">See plans</Link></Row>}
    </Group>
  );
}
