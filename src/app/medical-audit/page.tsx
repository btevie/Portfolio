import type { Metadata } from "next";
import { MedicalAuditApp } from "@/components/medical-audit/medical-audit-app";

export const metadata: Metadata = { title: "Private medical bill audit" };
export default function Page() { return <MedicalAuditApp />; }
