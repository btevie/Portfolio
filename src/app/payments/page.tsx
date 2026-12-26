import type { Metadata } from "next";
import { PaymentsCheck } from "@/components/payments-check";
import { ProOnly } from "@/components/upgrade";

export const metadata: Metadata = { title: "Bank statement check" };
export default function Page() { return <ProOnly feature="business-tools"><PaymentsCheck /></ProOnly>; }
