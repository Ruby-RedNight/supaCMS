import { resolveContentLink, type TextBlock } from '@/lib/content-links';
import '../app/fieldnotes.css';
import { SiteTheme } from './docs/theme';
import type { ReactNode } from 'react';
import Link from '@/components/site-link';
import { ArrowUpRight, ArrowRight, Braces, PencilLine } from 'lucide-react';
import { getPublication, sampleMode } from '@/lib/cms';
import type { Block } from '@/lib/content-model';
export async function JournalHeader() {
  const publication = await getPublication();
  return (
    <>
      <div className="demo-ribbon">
        <div className="journal-wrap">
          <Link href="/">← supaCMS</Link>
          <span>
            Fieldnotes ·{' '}
            {sampleMode() ? 'Sample edition' : 'Published CMS content'}
          </span>
          <SiteTheme />
        </div>
      </div>
      <header className="journal-nav journal-wrap">
        <Link href="/demo" className="journal-brand">
          <svg
            width="48"
            height="40"
            viewBox="0 0 48 40"
            fill="currentColor"
            aria-hidden="true"
          >
            <circle cx="34" cy="10" r="8" fill="#ec7545" />
            <path d="M0 36 17 6l16 30h-7L17 19 7 36zM30 24l4-6 13 18h-9zM12 36l5-9 5 9z" />
          </svg>
          {publication.home.data.name}
        </Link>
        <nav aria-label="Publication navigation">
          <Link href="/demo/library">All stories</Link>
          <Link href="/demo#reading-paths">Reading paths</Link>
          <Link href="/demo/blocks">Site blocks</Link>
          <Link href="/demo#desk">
            Editor’s desk <PencilLine size={15} />
          </Link>
        </nav>
      </header>
    </>
  );
}
export async function JournalFooter() {
  const publication = await getPublication();
  return (
    <footer id="colophon" className="colophon journal-wrap">
      <div>
        <h2>
          How this edition
          <br />
          comes together
        </h2>
        <Link className="fn-source-link" href="/demo#desk">
          Try the editor’s desk <ArrowRight size={16} />
        </Link>
      </div>
      <div className="colophon-details">
        <Braces size={26} />
        <h3>One record, several views</h3>
        <p>
          The homepage points to a featured article. Each article links to a
          shared author and stores its text, quotes and code as blocks. Open a
          story to inspect the fields behind it.
        </p>
        <p>
          {sampleMode()
            ? 'This sample uses a snapshot of published records.'
            : 'The page fetches published records from the CMS.'}{' '}
          The editing exercise runs in this tab. Reload the page to discard your
          changes.
        </p>
        <a href="/content/published.json" target="_blank" rel="noreferrer">
          Published content · JSON <ArrowUpRight size={16} />
        </a>
        <Link href="/content/published.md">
          Compact Markdown <ArrowUpRight size={16} />
        </Link>
        <div className="provenance">
          <span>{publication.recordCount} CMS records</span>
          <span>{sampleMode() ? 'Sample edition' : 'Live API delivery'}</span>
        </div>
        <p className="small">
          {sampleMode() ? 'Source snapshot' : 'Fetched'}{' '}
          <time dateTime={publication.generatedAt}>
            {new Date(publication.generatedAt).toISOString().slice(0, 10)}
          </time>
        </p>
      </div>
      <div className="journal-end">
        <span>Fieldnotes · A demonstration publication</span>
        <a href="https://github.com/Ruby-RedNight/supaCMS">GitHub ↗</a>
        <Link href="/">
          Back to supaCMS <ArrowRight size={16} />
        </Link>
      </div>
    </footer>
  );
}
export function ContentBlock({
  block,
  index,
}: {
  block: Block;
  index: number;
}) {
  switch (block.type) {
    case 'code':
      return (
        <figure className="fn-code">
          <figcaption>
            {block.caption} · {block.language}
          </figcaption>
          <pre>
            <code>{block.code}</code>
          </pre>
        </figure>
      );
    case 'comparison':
      return (
        <section className="fn-comparison">
          <h3>{block.title}</h3>
          <div>
            <p>
              <b>Before</b>
              {block.before}
            </p>
            <p>
              <b>After</b>
              {block.after}
            </p>
          </div>
        </section>
      );
    case 'paragraph':
      return (
        <p data-cms-field={`/data/body/blocks/${index}/text`}>{block.text}</p>
      );
    case 'heading':
      return (
        <h2 data-cms-field={`/data/body/blocks/${index}/text`}>{block.text}</h2>
      );
    case 'quote':
      return (
        <blockquote>
          <p>{block.text}</p>
          <cite>{block.attribution}</cite>
        </blockquote>
      );
    case 'callout':
      return (
        <aside className="article-callout">
          <Braces size={22} />
          <div>
            <h3>{block.title}</h3>
            <p>{block.text}</p>
          </div>
        </aside>
      );
    case 'flow':
      return (
        <ol className="article-flow" aria-label="Workflow">
          {block.steps.map((step, i) => (
            <li key={`${i}-${step}`}>
              <span>{String(i + 1).padStart(2, '0')}</span>
              {step}
              {i < block.steps.length - 1 && (
                <ArrowRight size={15} aria-hidden="true" />
              )}
            </li>
          ))}
        </ol>
      );
  }
}

export async function RichText({ blocks }: { blocks: TextBlock[] }) {
  const publication = await getPublication();
  return (
    <div className="reading-note">
      {blocks.map((block) => (
        <p key={block._key}>
          {block.children.map((span) => {
            let node: ReactNode = span.text;
            for (const mark of span.marks) {
              const annotation = block.markDefs.find((d) => d._key === mark);
              if (annotation) {
                const href = resolveContentLink(
                  annotation,
                  publication.articles,
                );
                if (href) node = <a href={href}>{node}</a>;
              } else if (mark === 'strong') node = <strong>{node}</strong>;
              else if (mark === 'em') node = <em>{node}</em>;
              else if (mark === 'code') node = <code>{node}</code>;
            }
            return <span key={span._key}>{node}</span>;
          })}
        </p>
      ))}
    </div>
  );
}
