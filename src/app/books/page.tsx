import type { Metadata } from "next";
import { Books } from "@/components/pro/books";

export const metadata: Metadata = { title: "Books and controls" };
export default function Page() { return <Books />; }
