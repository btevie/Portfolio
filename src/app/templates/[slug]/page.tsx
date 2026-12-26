import { notFound } from "next/navigation";
import { CopyLetter } from "@/components/seo/copy-letter";
import { Related, SeoShell, seoMetadata } from "@/components/seo/shell";
import { TOPICS } from "@/lib/seo/content";
import { SEO_SLUGS, type SeoSlug } from "@/lib/seo/routes";

type Props = { params: Promise<{ slug: string }> };
const find = async ({ params }: Props) => { const { slug } = await params; return SEO_SLUGS.includes(slug as SeoSlug) ? (slug as SeoSlug) : notFound(); };
export async function generateMetadata(props: Props) { return seoMetadata("templates", await find(props)); }

export default async function Page(props: Props) {
  const slug = await find(props);
  const page = TOPICS[slug].template;
  return (
    <SeoShell title={page.title} intro={page.intro}>
      <div className="space-y-4">
        <CopyLetter text={`Subject: ${page.subject}\n\n${page.body}`} />
        <pre className="rounded-xl border p-5 font-sans text-base leading-relaxed whitespace-pre-wrap">{`Subject: ${page.subject}\n\n${page.body}`}</pre>
      </div>
      <section>
        <h2 className="text-xl font-semibold tracking-tight">What to attach</h2>
        <ul className="mt-2 list-disc space-y-1 pl-5">{page.attach.map((a) => <li key={a}>{a}</li>)}</ul>
        <p className="mt-3 text-sm text-muted-foreground">A starting point, not legal or medical advice. No sign-in needed.</p>
      </section>
      <Related slug={slug} from="templates" />
    </SeoShell>
  );
}
