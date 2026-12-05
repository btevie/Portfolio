import { redirect } from "next/navigation";

export default function DataPage() { redirect("/settings?tab=privacy"); } // "Your data" links land on the backups, not the menu
