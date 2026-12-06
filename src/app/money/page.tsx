import type { Metadata } from "next";
import { MoneyHub } from "@/components/money/money-hub";

export const metadata: Metadata = { title: "Money: safe to spend, budgets and savings" };
export default function Page() { return <MoneyHub />; }
