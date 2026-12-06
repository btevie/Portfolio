import type { Metadata } from "next";
import { WatchView } from "@/components/parity/watch-view";

export const metadata: Metadata = { title: "Subscriptions and price watch" };
export default function Page() { return <WatchView />; }
