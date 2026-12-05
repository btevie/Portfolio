import type { Metadata } from "next";
import { PhoneSender } from "@/components/phone-sender";

export const metadata: Metadata = { title: "Phone camera" };
export default function Page() { return <PhoneSender />; }
