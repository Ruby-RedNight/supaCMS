import { compactMarkdown } from '@/lib/compact';
import { edition, deck } from '@/lib/edition';
import { cmsJSON, sampleMode } from '@/lib/cms';
export const dynamic = 'force-dynamic';
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ file: string }> },
) {
  const { file } = await params;
  if (!/^[a-zA-Z0-9_-]+\.(json|md)$/.test(file))
    return new Response('Not found', { status: 404 });
  const md = file.endsWith('.md');
  const id = file.split('.')[0];
  const render = (value: Parameters<typeof compactMarkdown>[0]) =>
    md
      ? new Response(compactMarkdown(value), {
          headers: {
            'Content-Type': 'text/markdown; charset=utf-8',
            'Cache-Control': 'no-store',
          },
        })
      : Response.json(value, { headers: { 'Cache-Control': 'no-store' } });
  if (sampleMode()) {
    const item =
      id === 'published'
        ? edition
        : id === deck.entry_id
          ? deck
          : edition.records.find((r) => r.entry_id === id);
    return item ? render(item) : new Response('Not found', { status: 404 });
  }
  if (id === 'published') {
    const pages = await Promise.all(
      [
        'journal-site',
        'journal-article',
        'journal-author',
        'journal-collection',
      ].map((model) => cmsJSON('/v1/content/query', { model, limit: 100 })),
    );
    const snapshot = {
      source: 'live supaCMS API',
      mode: 'live',
      generated_at: new Date().toISOString(),
      records: pages.flatMap((p) => p.items),
    };
    return render(snapshot);
  }
  const { requestCMS } = await import('@/lib/cms-client');
  const { connection } = await import('@/lib/cms');
  const r = await requestCMS(connection(), '/v1/content/' + id);
  if (md && r.ok)
    return render((await r.json()) as Parameters<typeof compactMarkdown>[0]);
  return new Response(await r.text(), {
    status: r.status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
    },
  });
}
