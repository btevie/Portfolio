import type { Metadata } from "next";
import { Suspense } from "react";
import { BillsTabs } from "@/components/bills-tabs";
import { ListSkeleton } from "@/components/skeletons";
import { InvoiceList } from "@/components/invoice-list";

export const metadata: Metadata = { title: "Invoices" };
export default function Page() { return <><BillsTabs /><Suspense fallback={<ListSkeleton />}><InvoiceList /></Suspense></>; }
