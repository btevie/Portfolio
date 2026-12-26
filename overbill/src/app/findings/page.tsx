import type { Metadata } from "next";
import { FindingsQueue } from "@/components/findings-queue";

export const metadata: Metadata = { title: "Findings" };
export default function Page() { return <FindingsQueue />; }
