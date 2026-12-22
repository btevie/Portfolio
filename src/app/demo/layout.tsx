import type { Metadata } from "next";

export const metadata: Metadata = { title: "Sample data" };

export default function Layout({ children }: { children: React.ReactNode }) { return children; }
