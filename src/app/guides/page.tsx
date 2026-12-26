import { SectionIndex, seoMetadata } from "@/components/seo/shell";

export const metadata = seoMetadata("guides");

export default function Page() {
  return <SectionIndex section="guides" intro="What to do once you have found one." />;
}
