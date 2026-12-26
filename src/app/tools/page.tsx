import { SectionIndex, seoMetadata } from "@/components/seo/shell";

export const metadata = seoMetadata("tools");

export default function Page() {
  return <SectionIndex section="tools" intro="Small calculators for common billing problems. No sign-in, and nothing leaves your browser." />;
}
