import { notFound } from 'next/navigation';
import { getWebsite } from '@/lib/cms';
import { DocsShell } from '@/components/docs/shell';
import { Markdown } from '@/components/docs/markdown';
export const dynamic = 'force-dynamic';
export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const { features } = await getWebsite();
  const f = features.find((f: any) => f.slug === slug);
  return { title: `${f?.title ?? 'Feature'} — supaCMS`, description: f?.text };
}
export default async function Feature({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const { features } = await getWebsite();
  const f = features.find((f: any) => f.slug === slug);
  if (!f) notFound();
  return (
    <DocsShell>
      <div className="docs-heading">
        <p className="eyebrow">FEATURE GUIDE / SUPACMS 1.1</p>
        <h1>{f.title}</h1>
        <p>{f.text}</p>
      </div>
      <Markdown text={f.body} />
      <p className="docs-notice">
        Source record <code>{f.entry_id}</code> in the feature collection.
      </p>
    </DocsShell>
  );
}
