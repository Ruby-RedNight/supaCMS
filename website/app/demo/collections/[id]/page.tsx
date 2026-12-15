import Link from '@/components/site-link';
import { notFound } from 'next/navigation';
import { getPublication } from '@/lib/cms';
import { JournalHeader, JournalFooter } from '@/components/journal';
import { articlePath } from '@/lib/content-links';
export const dynamic = 'force-dynamic';
export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const p = await getPublication();
  return {
    title: `${p.collections.find((c) => c.data.route === `/demo/collections/${id}`)?.data.title ?? 'Reading path'} — Fieldnotes`,
  };
}
export default async function Collection({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const p = await getPublication();
  const c = p.collections.find(
    (c) => c.data.route === `/demo/collections/${id}`,
  );
  if (!c) notFound();
  return (
    <div className="journal">
      <JournalHeader />
      <main className="journal-wrap fn-library">
        <p className="mono-label">
          A FIELDNOTES READING PATH / {c.data.articles.length} STORIES
        </p>
        <h1>{c.data.title}</h1>
        <p className="fn-deck">{c.data.description}</p>
        <ol className="fn-reading-path">
          {c.data.articles.map((id, i) => {
            const a = p.articles.find((a) => a.entry_id === id)!;
            return (
              <li key={id}>
                <span>{String(i + 1).padStart(2, '0')}</span>
                <div>
                  <p className="mono-label">
                    {a.data.category} / {a.data.read_minutes} MIN READ
                  </p>
                  <h2>
                    <Link href={articlePath(a.data)}>{a.data.title} ↗</Link>
                  </h2>
                  <p>{a.data.summary}</p>
                </div>
              </li>
            );
          })}
        </ol>
        <details className="fn-inspector">
          <summary>A collection of references</summary>
          <p>
            This reading path stores ordered article IDs. Titles and summaries
            come from the same published records used everywhere else.
          </p>
          <pre>{JSON.stringify(c, null, 2)}</pre>
          <a href={`/content/${c.entry_id}.md`}>Compact Markdown ↗</a>
        </details>
      </main>
      <JournalFooter />
    </div>
  );
}
