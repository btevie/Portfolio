import type { Metadata } from "next";
import { PeriodClose } from "@/components/ap/period-close";
import { ProOnly } from "@/components/upgrade";

export const metadata: Metadata = { title: "Month-end close" };
export default function Page() { return <ProOnly feature="business-tools"><PeriodClose /></ProOnly>; }
