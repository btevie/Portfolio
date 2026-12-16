import type { Metadata } from "next";
import { ForensicHub } from "@/components/forensic/forensic-hub";

export const metadata: Metadata = { title: "Forensic review" };
export default function Page() { return <ForensicHub />; }
