import { sampleStories } from '@/lib/edition';
import { notFound } from 'next/navigation';
import { getPublication, cmsJSON, sampleMode } from '@/lib/cms';
import { journalQuery } from '@/lib/journal-query';
import { JournalHeader, JournalFooter } from '@/components/journal';
import { JournalCards } from '@/components/journal-cards';
export const dynamic = 'force-dynamic';
export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const p = await getPublication();
  return {
    title: `${p.authors.find((a) => (a.data.route ?? `/demo/authors/${a.entry_id}`) === `/demo/authors/${id}`)?.data.name ?? 'Contributor'} — Fieldnotes`,
  };
}
export default async function Author({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const p = await getPublication();
  const a = p.authors.find(
    (a) =>
      (a.data.route ?? `/demo/authors/${a.entry_id}`) === `/demo/authors/${id}`,
  );
  if (!a) notFound();
  const query = { ...journalQuery({ author: a.entry_id }), limit: 100 };
  const result = sampleMode()
    ? sampleStories({ author: a.entry_id })
    : await cmsJSON<
        ReturnType<typeof sampleStories> & { next_cursor?: string }
      >('/v1/content/query', query);
  return (
    <div className="journal">
      <JournalHeader />
      <main className="journal-wrap fn-library">
        <p className="mono-label">CONTRIBUTOR / {a.data.role}</p>
        <h1>{a.data.name}</h1>
        <p className="fn-deck">{a.data.bio}</p>
        <div className="section-line">
          <h2>From this desk</h2>
          <span>{result.total} STORIES</span>
        </div>
        <JournalCards articles={result.items} />
        <details className="fn-inspector">
          <summary>One author record, many bylines</summary>
          <p>
            Every byline points to {a.entry_id}. This page queries the author
            reference, so new published stories appear automatically.
          </p>
          <pre>{JSON.stringify(query, null, 2)}</pre>
          <a href={`/content/${a.entry_id}.json`}>Contributor JSON ↗</a>
          {' · '}
          <a href={`/content/${a.entry_id}.md`}>Compact Markdown ↗</a>
        </details>
      </main>
      <JournalFooter />
    </div>
  );
}
