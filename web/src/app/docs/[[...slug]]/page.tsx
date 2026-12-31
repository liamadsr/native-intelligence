import { source } from '@/lib/source';
import {
  DocsPage,
  DocsBody,
  DocsDescription,
  DocsTitle,
} from 'fumadocs-ui/layouts/docs/page';
import { notFound } from 'next/navigation';
import defaultMdxComponents from 'fumadocs-ui/mdx';
import { RoadmapEmbed } from '@/components/roadmap/roadmap-embed';
import { PlanList } from '@/components/billing/plan-list'
import { PlanPrice } from '@/components/billing/plan-price'
import { appUrl } from '@/lib/app-url'

// Rendered when asked for: a page may have prices in it, and those are rows an
// admin changes with no release. The image is built without a database.
export const dynamic = 'force-dynamic'

export default async function Page(props: {
  params: Promise<{ slug?: string[] }>;
}) {
  const params = await props.params;
  const page = source.getPage(params.slug);
  if (!page) notFound();

  const MDX = page.data.body;

  return (
    <DocsPage toc={page.data.toc} full={page.data.full}>
      <DocsTitle>{page.data.title}</DocsTitle>
      <DocsDescription>{page.data.description}</DocsDescription>
      <DocsBody>
        {/* RoadmapTimeline: the live roadmap, used by content/docs/roadmap.mdx. PlanPrice, PlanList: the plans' prices, never typed in a page. */}
        <MDX components={{ ...defaultMdxComponents, RoadmapTimeline: RoadmapEmbed, PlanPrice, PlanList }} />
      </DocsBody>
    </DocsPage>
  );
}

export async function generateMetadata(props: {
  params: Promise<{ slug?: string[] }>;
}) {
  const params = await props.params;
  const page = source.getPage(params.slug);
  if (!page) notFound();

  const url = `${appUrl()}${page.url}`;
  return {
    title: page.data.title,
    description: page.data.description,
    alternates: { canonical: page.url },
    openGraph: {
      title: page.data.title,
      description: page.data.description,
      url,
      type: 'website' as const,
    },
  };
}
