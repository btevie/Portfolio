import type { Metadata } from "next";
import { Suspense } from "react";
import { QuickCapture } from "@/components/quick-capture";
import { UploadFlow } from "@/components/upload-flow";

export const metadata: Metadata = { title: "Upload invoice" };
export default function Page() { return <><QuickCapture /><Suspense><UploadFlow /></Suspense></>; }
