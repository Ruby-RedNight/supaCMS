import Link from '@/components/site-link';
import { DocsShell } from '@/components/docs/shell';
import { getWebsite } from '@/lib/cms';
export const dynamic = 'force-dynamic';
export const metadata = {
  title: 'Developer documentation — supaCMS',
  description:
    'Practical guides, live examples, and the complete supaCMS API reference for humans and agents.',
};
export default async function Docs() {
  const { guides } = await getWebsite();
  return (
    <DocsShell>
      <div className="docs-heading">
        <p className="eyebrow">DOCUMENTATION / V1.1.1</p>
        <h1>
          From first draft
          <br />
          to published page.
        </h1>
        <p>
          Build an editorial workflow on Supabase. Define your models, review
          drafts in Studio and fetch published content from your app.
        </p>
        <div className="docs-actions">
          <Link className="button primary" href="/docs/quickstart">
            Set up a project
          </Link>
          <Link className="button" href="/docs/studio">
            Try Studio
          </Link>
        </div>
      </div>
      <div className="guide-grid">
        {guides.map(
          (g: { title: string; slug: string; summary: string }, i: number) => (
            <Link href={'/docs/' + g.slug} key={g.slug}>
              <span>{String(i + 1).padStart(2, '0')}</span>
              <h2>{g.title}</h2>
              <p>{g.summary}</p>
              <b>Read guide ↗</b>
            </Link>
          ),
        )}
      </div>
    </DocsShell>
  );
}
