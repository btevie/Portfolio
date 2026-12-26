import type { Metadata } from "next";
import { ReconHub } from "@/components/recon/recon-hub";

export const metadata: Metadata = { title: "Reconcile and guard" };
export default function Page() { return <ReconHub />; }
