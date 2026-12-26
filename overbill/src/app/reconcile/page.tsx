import type { Metadata } from "next";
import { ReconHub } from "@/components/recon/recon-hub";

export const metadata: Metadata = { title: "Reconcile, guard and rate-hold watch" };
export default function Page() { return <ReconHub />; }
