import type { Metadata } from "next";
import { PeriodClose } from "@/components/ap/period-close";

export const metadata: Metadata = { title: "Month-end close" };
export default function Page() { return <PeriodClose />; }
