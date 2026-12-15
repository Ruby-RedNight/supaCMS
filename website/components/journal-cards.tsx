import Link from '@/components/site-link';
import { articlePath } from '@/lib/content-links';
import type { Article, RecordEntry } from '@/lib/content-model';
export function JournalCards({
  articles,
}: {
  articles: RecordEntry<Article>[];
}) {
  return (
    <div className="article-grid">
      {articles.map((a) => (
        <article key={a.entry_id}>
          <p className="mono-label">
            {a.data.category} / {a.data.read_minutes} MIN READ
          </p>
          <h3>
            <Link href={articlePath(a.data)}>{a.data.title}</Link>
          </h3>
          <p>{a.data.summary}</p>
          <Link className="text-link" href={articlePath(a.data)}>
            Read story →
          </Link>
        </article>
      ))}
    </div>
  );
}
