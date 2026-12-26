import { SectionIndex, seoMetadata } from "@/components/seo/shell";

export const metadata = seoMetadata("check");

export default function Page() {
  return <SectionIndex section="check" intro="Short answers for spotting a problem on a bill." />;
}
