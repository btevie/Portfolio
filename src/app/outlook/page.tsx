import type { Metadata } from "next";
import { PageHeader } from "@/components/ui";
import { OutlookView } from "@/components/outlook-view";

export const metadata: Metadata = { title: "Outlook: what your bills will likely cost" };
export default function Page() {
  return (
    <div className="min-w-0">
      <PageHeader title="Outlook" description="What your bills will likely cost over the next months, and which vendors changed their prices. Everything stays in this browser." />
      <OutlookView />
    </div>
  );
}
