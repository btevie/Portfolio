import type { Metadata } from "next";
import { Books } from "@/components/pro/books";
import { ProOnly } from "@/components/upgrade";

export const metadata: Metadata = { title: "Books and controls" };
export default function Page() { return <ProOnly feature="business-tools"><Books /></ProOnly>; }
