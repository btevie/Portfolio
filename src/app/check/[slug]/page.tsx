import { notFound } from "next/navigation";
import { Answers, Related, SeoShell, seoMetadata } from "@/components/seo/shell";
import { TOPICS } from "@/lib/seo/content";
import { SEO_SLUGS, type SeoSlug } from "@/lib/seo/routes";

type Props = { params: Promise<{ slug: string }> };
const find = async ({ params }: Props) => { const { slug } = await params; return SEO_SLUGS.includes(slug as SeoSlug) ? (slug as SeoSlug) : notFound(); };
export async function generateMetadata(props: Props) { return seoMetadata("check", await find(props)); }

export default async function Page(props: Props) {
  const slug = await find(props);
  const page = TOPICS[slug].check;
  return (
    <SeoShell title={page.title} intro={page.intro}>
      <Answers items={page.answers} />
      <Related slug={slug} from="check" />
    </SeoShell>
  );
}
