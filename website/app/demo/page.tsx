import { articlePath } from '@/lib/content-links';
import Link from '@/components/site-link';
import type { Metadata } from 'next';
import { FieldnotesProof } from '@/components/fieldnotes-proof';
import { ArrowUpRight, ArrowRight } from 'lucide-react';
import { getPublication } from '@/lib/cms';
import { JournalHeader, JournalFooter } from '@/components/journal';
export const metadata: Metadata = {
  title: 'Fieldnotes — Try the editorial workflow',
  description:
    'Edit a Fieldnotes cover, review the draft and see how supaCMS delivers a published revision. Changes stay in your browser.',
};
export default async function Journal() {
  const publication = await getPublication();
  const { home, articles } = publication,
    featured = articles.find((a) => a.entry_id === home.data.featured)!;
  return (
    <div className="journal">
      <JournalHeader />
      <main>
        <div className="journal-wrap">
          <div className="fn-kicker">
            <p>
              One story, two views. <span>Try editing the cover.</span>
            </p>
            <span>{home.data.issue}</span>
            <a href="#controls">Try editing ↓</a>
          </div>
          <FieldnotesProof
            cover={{
              title: featured.data.title,
              summary: featured.data.summary,
              revision: featured.revision,
              id: featured.entry_id,
              model: featured.model_id,
              category: featured.data.category,
              minutes: featured.data.read_minutes,
              author: publication.authors.find(
                (a) => a.entry_id === featured.data.author,
              )!.data.name,
              href: articlePath(featured.data),
              blocks: featured.data.body.blocks.length,
            }}
          />
          <section className="fn-reading fn-workshop">
            <h2>Inside a Fieldnotes page</h2>
            <Link href="/demo/edit">
              <div>
                <h3>Edit a dispatch in place</h3>
                <p>
                  Rewrite a line on the page, move a quote and compare your
                  draft with the original.
                </p>
              </div>
              <span>
                Try the editor <ArrowRight size={18} />
              </span>
            </Link>
            <Link href="/demo/forms">
              <div>
                <h3>Build a field survey</h3>
                <p>
                  Choose the questions and check a sample response against the
                  form rules.
                </p>
              </div>
              <span>
                Try forms <ArrowRight size={18} />
              </span>
            </Link>
            <Link href="/demo/blocks">
              <div>
                <h3>Explore the block library</h3>
                <p>
                  See how a list becomes a menu, a slideshow or a two-column
                  spread. Inspect the data behind each example.
                </p>
              </div>
              <span>
                Browse blocks <ArrowRight size={18} />
              </span>
            </Link>
          </section>
          <section className="fn-more">
            <header>
              <h2>More from this issue</h2>
              <Link href="/demo/library">
                All {articles.length} stories <ArrowRight size={17} />
              </Link>
            </header>
            <div>
              {articles
                .filter((a) => a.entry_id !== featured.entry_id)
                .slice(0, 4)
                .map((a, i) => (
                  <article key={a.entry_id}>
                    <Link href={articlePath(a.data)}>
                      <picture>
                        <img
                          loading="lazy"
                          alt=""
                          width="1000"
                          height="600"
                          src={
                            i % 2 === 0
                              ? '/prints/coast.svg'
                              : '/prints/summit.svg'
                          }
                        />
                      </picture>
                      <div>
                        <span>
                          {a.data.category} · {a.data.read_minutes} min
                        </span>
                        <h3>
                          {a.data.title} <ArrowUpRight size={20} />
                        </h3>
                        <p>{a.data.summary}</p>
                      </div>
                    </Link>
                  </article>
                ))}
            </div>
          </section>
          <section id="reading-paths" className="fn-reading">
            <h2>Reading paths</h2>
            {publication.collections.map((c) => (
              <Link href={c.data.route} key={c.entry_id}>
                <div>
                  <h3>{c.data.title}</h3>
                  <p>{c.data.description}</p>
                </div>
                <span>
                  {c.data.articles.length} stories <ArrowRight size={18} />
                </span>
              </Link>
            ))}
          </section>
        </div>
      </main>
      <JournalFooter />
    </div>
  );
}
