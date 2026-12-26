import { SectionIndex, seoMetadata } from "@/components/seo/shell";

export const metadata = seoMetadata("templates");

export default function Page() {
  return <SectionIndex section="templates" intro="Copy a letter, fill in the brackets and send it yourself. No sign-in." />;
}
