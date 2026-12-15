import { articlePath, resolveContentLink } from '@/lib/content-links';
import Link from '@/components/site-link';
import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import { ArrowLeft, ArrowUpRight, Braces } from 'lucide-react';
import { getPublication } from '@/lib/cms';
import { displayDate } from '@/lib/content-model';
import {
  JournalHeader,
  JournalFooter,
  ContentBlock,
  RichText,
} from '@/components/journal';
type Props = { params: Promise<{ slug: string }> };
export const dynamic = 'force-dynamic';
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const publication = await getPublication();
  const article = publication.articles.find(
    (a) => articlePath(a.data) === `/demo/${slug}`,
  );
  return article
    ? {
        title: `${article.data.title} — Fieldnotes`,
        description: article.data.summary,
      }
    : { title: 'Article not found' };
}
export default async function ArticlePage({ params }: Props) {
  const publication = await getPublication();
  const { slug } = await params;
  const article = publication.articles.find(
    (a) => articlePath(a.data) === `/demo/${slug}`,
  );
  if (!article) notFound();
  const data = article.data,
    author = publication.authors.find((a) => a.entry_id === data.author)!;
  return (
    <div className="journal">
      <JournalHeader />
      <main
        className="article-page journal-wrap"
        data-cms-entry={article.entry_id}
        data-cms-revision={article.revision}
      >
        <Link className="back-link" href="/demo">
          <ArrowLeft size={16} />
          All fieldnotes
        </Link>
        <header className="article-title">
          <p className="mono-label">
            {data.category} / NOTE {data.number}
          </p>
          <h1 data-cms-field="/data/title">{data.title}</h1>
          <p className="article-deck" data-cms-field="/data/summary">
            {data.summary}
          </p>
          <div className="byline">
            <span className="author-avatar">{author.data.initials}</span>
            <div>
              <Link
                href={author.data.route ?? `/demo/authors/${author.entry_id}`}
              >
                <strong>{author.data.name} ↗</strong>
              </Link>
              <span>
                <time dateTime={data.date}>{displayDate(data.date)}</time> ·{' '}
                {data.read_minutes} min read
              </span>
            </div>
            <span className="revision">
              Published revision {article.revision}
            </span>
          </div>
          <a className="fn-source-link" href="#record">
            <Braces size={17} /> Inspect story data ↓
          </a>
        </header>
        <div className="article-body">
          {data.body.blocks.map((block, index) => (
            <ContentBlock key={index} block={block} index={index} />
          ))}
          {data.reading_note && <RichText blocks={data.reading_note} />}
          <div className="record-link">
            <span>This article, without the template.</span>
            <a
              href={`/content/${article.entry_id}.json`}
              target="_blank"
              rel="noreferrer"
            >
              JSON <ArrowUpRight size={17} />
            </a>
            <a href={`/content/${article.entry_id}.md`}>
              Compact Markdown <ArrowUpRight size={17} />
            </a>
          </div>
        </div>
        <details className="fn-inspector">
          <summary>Inside this record · revision {article.revision}</summary>
          <p id="record">
            This is the record used to render this article. The author and
            related stories are references; blocks stay structured independently
            of this template.
          </p>
          <dl>
            <dt>Model</dt>
            <dd>
              {article.model_id} · v{article.model_version}
            </dd>
            <dt>Entry</dt>
            <dd>{article.entry_id}</dd>
            <dt>Author reference</dt>
            <dd>
              <Link
                href={author.data.route ?? `/demo/authors/${author.entry_id}`}
              >
                {data.author}
              </Link>
            </dd>
          </dl>
          <pre>{JSON.stringify(article, null, 2)}</pre>
          <Link href="/playground">Try the editing workflow</Link>
        </details>
        <aside className="read-next">
          <span className="mono-label">KEEP READING</span>
          {publication.articles
            .filter((a) =>
              data.related?.some(
                (link) => link.kind === 'internal' && link.entry === a.entry_id,
              ),
            )
            .map((a) => (
              <Link
                href={resolveContentLink(
                  { _type: 'link', kind: 'internal', entry: a.entry_id },
                  publication.articles,
                )!}
                key={a.entry_id}
              >
                {a.data.title}
                <ArrowUpRight size={22} />
              </Link>
            ))}
        </aside>
      </main>
      <JournalFooter />
    </div>
  );
}
