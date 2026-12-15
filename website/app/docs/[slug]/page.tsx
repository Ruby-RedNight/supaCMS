import Link from '@/components/site-link';
import { notFound } from 'next/navigation';
import { getWebsite } from '@/lib/cms';
export const dynamic = 'force-dynamic';
import { DocsShell } from '@/components/docs/shell';
import { Markdown } from '@/components/docs/markdown';
export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const { guides } = await getWebsite();
  const guide = guides.find((g: any) => g.slug === slug);
  return {
    title: `${guide?.title ?? 'Not found'} — supaCMS`,
    description: guide?.summary,
  };
}
export default async function Guide({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const { guides } = await getWebsite();
  const g = guides.find((g: any) => g.slug === slug);
  if (!g) notFound();
  return (
    <DocsShell active={slug}>
      <div className="docs-heading">
        <p className="eyebrow">GUIDE / {slug.toUpperCase()}</p>
        <h1>{g.title}</h1>
        <p>{g.summary}</p>
        <a href={'/docs-text/' + slug + '.md'}>Read as Markdown ↗</a>
      </div>
      <Markdown text={g.body} />
      <div className="docs-actions">
        <Link href="/reference">Find an endpoint →</Link>
        <Link href="/playground">Try the playground →</Link>
      </div>
    </DocsShell>
  );
}
