import Link from '@/components/site-link';
import { deck } from '@/lib/edition';
import { cmsJSON, sampleMode } from '@/lib/cms';
import { slideshowData } from '@/lib/slideshow';
import { SlideDeck, SlideshowLab } from '@/components/slideshow';
import { JournalHeader, JournalFooter } from '@/components/journal';
import schema from '@/content/slideshow-schema.json';
export const dynamic = 'force-dynamic';
export const metadata = {
  title: 'A content type in motion — supaCMS slideshow',
  description:
    'Define a slideshow content type, inspect its schema, and propose, preview and publish your own live presentation.',
};
export default async function SlideshowPage() {
  const record = sampleMode()
    ? deck
    : await cmsJSON<typeof deck>('/v1/content/agent-slideshow');
  const data = slideshowData(record.data);
  return (
    <div className="journal">
      <JournalHeader />
      <main className="journal-wrap fn-library">
        <p className="mono-label">
          CONTENT TYPE / SLIDESHOW / {sampleMode() ? 'SAMPLE' : 'LIVE REVISION'}{' '}
          {record.revision}
        </p>
        <h1>{data.title}</h1>
        <p className="fn-deck">{data.description}</p>
        <SlideDeck data={data} />
        <p>
          <Link
            className="journal-cta"
            href="/demo/presentations/agent-slideshow"
          >
            Open the rendered presentation →
          </Link>
        </p>
        <div className="slide-explanation">
          <div>
            <span className="mono-label">01 / MODEL</span>
            <h2>Define the shape.</h2>
            <p>
              A versioned JSON Schema defines the title, description, and keyed
              slides. The CMS validates every write.
            </p>
          </div>
          <div>
            <span className="mono-label">02 / ENTRY</span>
            <h2>Write the content.</h2>
            <p>
              This deck is one published record. Slide keys stay stable when an
              agent changes their order.
            </p>
          </div>
          <div>
            <span className="mono-label">03 / FRONTEND</span>
            <h2>Choose the presentation.</h2>
            <p>
              This React component adds navigation and layout. The same JSON can
              power a different website or app.
            </p>
          </div>
        </div>
        <details className="fn-inspector">
          <summary>The slideshow content type · JSON Schema</summary>
          <p>
            This schema creates the slideshow model with POST /v1/models. Schema
            changes require schema:write; the isolated lab uses the existing
            model.
          </p>
          <pre>{JSON.stringify({ id: 'slideshow', schema }, null, 2)}</pre>
          <Link href="/docs/content-types">
            Step-by-step model and entry requests →
          </Link>
        </details>
        <details className="fn-inspector">
          <summary>Inspect the slideshow record</summary>
          <pre>{JSON.stringify(record, null, 2)}</pre>
        </details>
        {sampleMode() ? (
          <Link className="journal-cta" href="/docs/studio">
            Try local Studio
          </Link>
        ) : (
          <SlideshowLab initial={data} />
        )}
      </main>
      <JournalFooter />
    </div>
  );
}
