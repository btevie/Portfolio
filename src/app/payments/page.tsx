import type { Metadata } from "next";
import { FxLedgerCard } from "@/components/fx-panel";
import { PaymentsCheck } from "@/components/payments-check";

export const metadata: Metadata = { title: "Bank statement check" };
export default function Page() { return <><PaymentsCheck /><div className="mx-auto max-w-3xl lg:max-w-none"><FxLedgerCard /></div></>; }
