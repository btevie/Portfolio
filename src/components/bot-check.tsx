"use client";
import { useEffect, useRef } from "react";

/** Cloudflare Turnstile. Shown only when the site key is set; the server checks the answer (src/server/bot.ts). */
export const botCheckKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? "";
const SRC = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

type Turnstile = { render(el: HTMLElement, o: { sitekey: string; callback: (token: string) => void; "expired-callback": () => void }): string; remove(id: string): void };
declare global { interface Window { turnstile?: Turnstile } }

export function BotCheck({ onToken }: { onToken: (token: string) => void }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let widget: string | undefined, gone = false;
    const draw = () => { if (!gone && box.current && window.turnstile) widget = window.turnstile.render(box.current, { sitekey: botCheckKey, callback: onToken, "expired-callback": () => onToken("") }); };
    let script = document.querySelector<HTMLScriptElement>(`script[src="${SRC}"]`);
    if (window.turnstile) draw();
    else {
      if (!script) { script = document.createElement("script"); script.src = SRC; script.async = true; document.head.appendChild(script); }
      script.addEventListener("load", draw);
    }
    return () => { gone = true; script?.removeEventListener("load", draw); if (widget) window.turnstile?.remove(widget); };
  }, [onToken]);
  return <div ref={box} data-testid="bot-check" />;
}
