import type { Metadata } from "next";
import { FindingsQueue } from "@/components/findings-queue";

export const metadata: Metadata = { title: "All findings" };
export default function Page() { return <FindingsQueue />; }
