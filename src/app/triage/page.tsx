import type { Metadata } from "next";
import { TriageView } from "@/components/insights/triage-view";

export const metadata: Metadata = { title: "Prioritise" };
export default function Page() { return <TriageView />; }
