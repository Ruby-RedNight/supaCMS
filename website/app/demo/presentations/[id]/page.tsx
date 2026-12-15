import { SiteTheme } from '@/components/docs/theme';
import { notFound } from 'next/navigation';
import { deck } from '@/lib/edition';
import { connection, sampleMode } from '@/lib/cms';
import { requestCMS } from '@/lib/cms-client';
import { slideshowData } from '@/lib/slideshow';
import { SlideDeck } from '@/components/slideshow';
import Link from '@/components/site-link';
export const dynamic = 'force-dynamic';
export default async function Presentation({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  if (!/^[a-zA-Z0-9_-]+$/.test(id)) notFound();
  if (sampleMode() && id !== deck.entry_id) notFound();
  const r = sampleMode()
    ? Response.json(deck)
    : await requestCMS(connection(), '/v1/content/' + id);
  if (r.status === 404) notFound();
  if (!r.ok) throw Error('Published presentation unavailable');
  const record = (await r.json()) as typeof deck;
  if (record.model_id !== 'slideshow') notFound();
  const data = slideshowData(record.data);
  return (
    <main className="journal presentation-reader">
      <div className="journal-wrap">
        <div className="reader-tools">
          <Link href="/demo">Fieldnotes</Link>
          <SiteTheme />
        </div>
        <p className="mono-label">
          {sampleMode()
            ? 'SAMPLE PRESENTATION'
            : 'PUBLISHED PRESENTATION / REVISION'}{' '}
          {record.revision}
        </p>
        <h1>{data.title}</h1>
        <p>{data.description}</p>
        <SlideDeck data={data} />
        <footer>
          <Link href="/demo/slideshow">How this content type works →</Link>
          <a href={`/content/${id}.json`}>View the content as JSON ↗</a>
          {' · '}
          <a href={`/content/${id}.md`}>Compact Markdown ↗</a>
        </footer>
      </div>
    </main>
  );
}
