import type { Metadata } from "next";
import { Suspense } from "react";
import { BillsExtras } from "@/components/bills-extras";
import { BillsTabs } from "@/components/bills-tabs";
import { ListSkeleton } from "@/components/skeletons";
import { InvoiceList } from "@/components/invoice-list";

export const metadata: Metadata = { title: "Bills" };
export default function Page() { return <><BillsTabs /><Suspense fallback={<ListSkeleton />}><InvoiceList /></Suspense><BillsExtras /></>; }
