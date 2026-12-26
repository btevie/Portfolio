import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AgentRun } from "@/components/agent-run";

export const metadata: Metadata = { title: "Agent run", robots: { index: false, follow: false } };

/** An extra check for whoever runs Overbill, not a public feature: a live site answers "not found" unless it opts in. */
export default function Page() {
  if (process.env.NODE_ENV === "production" && process.env.OVERBILL_AGENTS !== "1") notFound();
  return <AgentRun />;
}
