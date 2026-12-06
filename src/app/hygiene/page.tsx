import type { Metadata } from "next";
import { HygieneReview } from "@/components/hygiene-review";

export const metadata: Metadata = { title: "Autopay review" };
export default function Page() { return <HygieneReview />; }
