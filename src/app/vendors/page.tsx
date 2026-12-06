import type { Metadata } from "next";
import { Suspense } from "react";
import { BillsTabs } from "@/components/bills-tabs";
import { CoverageMap } from "@/components/coverage-map";
import { ListSkeleton } from "@/components/skeletons";
import { VendorList } from "@/components/vendor-list";

export const metadata: Metadata = { title: "Vendors" };
export default function Page() { return <><BillsTabs /><Suspense fallback={<ListSkeleton kpis={false} />}><VendorList /><CoverageMap /></Suspense></>; }
