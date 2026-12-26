"use client";
import { useSyncExternalStore } from "react";

const never = () => () => {};

/**
 * Structured data for search engines, written into the server's HTML as the element's text. It is left out after an in-app page
 * change: React builds script elements from a markup string there, which this app's Trusted Types policy turns into plain text.
 */
export function JsonLd({ id, data }: { id: string; data: object }) {
  const keep = useSyncExternalStore(never, () => document.getElementById(id) !== null, () => true);
  return keep ? <script id={id} type="application/ld+json" suppressHydrationWarning>{JSON.stringify(data).replace(/</g, "\\u003c")}</script> : null;
}
