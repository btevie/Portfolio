import type { Metadata } from "next";
import { Suspense } from "react";
import { VendorList } from "@/components/vendor-list";
import VendorsLoading from "./loading";

export const metadata: Metadata = { title: "Vendors" };
export default function Page() { return <Suspense fallback={<VendorsLoading />}><VendorList /></Suspense>; }
