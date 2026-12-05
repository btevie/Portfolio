import type { Metadata } from "next";
import { PayRun } from "@/components/pay-run";

export const metadata: Metadata = { title: "Bills to pay" };
export default function Page() { return <PayRun />; }
