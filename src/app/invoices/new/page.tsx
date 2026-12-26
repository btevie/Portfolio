import type { Metadata } from "next";
import { Suspense } from "react";
import { UploadFlow } from "@/components/upload-flow";

export const metadata: Metadata = { title: "Check a bill" };
export default function Page() { return <Suspense><UploadFlow /></Suspense>; }
