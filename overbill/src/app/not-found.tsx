import type { Metadata } from "next";
import { NotFound } from "@/components/ui/ghost-404-page";

export const metadata: Metadata = { title: "Page not found" };

export default function NotFoundPage() {
  return <NotFound />;
}
