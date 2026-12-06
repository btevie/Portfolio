import type { Metadata } from "next";
import { SubsHub } from "@/components/subs/subs-hub";

export const metadata: Metadata = { title: "Subscriptions and price watch" };
export default function Page() { return <SubsHub />; }
