'use client';
import { useSyncExternalStore } from 'react';
import { categories, journalQuery } from '@/lib/journal-query';
import type { Article, RecordEntry } from '@/lib/content-model';
import { JournalCards } from '@/components/journal-cards';
import Link from '@/components/site-link';
import { filterStories } from '@/lib/filter-stories';

function subscribe(update: () => void) {
  window.addEventListener('popstate', update);
  return () => window.removeEventListener('popstate', update);
}
export function Archive({
  after,
  initialQ,
  initialCategory,
  initialResult,
  error,
  sample,
}: {
  after: string;
  initialQ: string;
  initialCategory: string;
  initialResult?: {
    items: RecordEntry<Article>[];
    total: number;
    next_cursor?: string;
  };
  error: boolean;
  sample: boolean;
}) {
  const raw = useSyncExternalStore(
    subscribe,
    () => location.search,
    () => null,
  );
  const search = sample && raw !== null ? new URLSearchParams(raw) : null;
  const filters = search
    ? {
        q: (search.get('q') ?? '').slice(0, 150),
        category: search.get('category') ?? '',
      }
    : { q: initialQ, category: initialCategory };
  const { q, category } = filters;
  const query = journalQuery({ ...filters, after });
  const result = sample
    ? {
        ...filterStories(initialResult?.items ?? [], filters),
        next_cursor: undefined,
      }
    : initialResult;
  const next = new URLSearchParams({
    q,
    category,
    ...(result?.next_cursor ? { after: result.next_cursor } : {}),
  });
  return (
    <>
      <form
        key={JSON.stringify(filters)}
        action="/demo/library"
        className="fn-search"
      >
        <div>
          <label htmlFor="story-query">Search the journal</label>
          <input
            id="story-query"
            type="search"
            name="q"
            defaultValue={q}
            maxLength={150}
            placeholder="Try reference, publication, or API"
          />
        </div>
        <fieldset>
          <legend>Topic</legend>
          {['', ...categories].map((c) => (
            <label key={c}>
              <input
                type="radio"
                name="category"
                value={c}
                defaultChecked={
                  category === c ||
                  (!categories.some((topic) => topic === category) && c === '')
                }
              />
              {c || 'All topics'}
            </label>
          ))}
        </fieldset>
        <button type="submit">Find stories →</button>
        <Link href="/demo/library">Clear filters</Link>
      </form>
      {error || !result ? (
        <div role="alert" className="fn-empty">
          <h2>This query could not be loaded.</h2>
          <p>
            The CMS may be unavailable, or this page cursor may no longer be
            valid.
          </p>
          <Link href="/demo/library">Start a fresh search →</Link>
        </div>
      ) : (
        <>
          <div className="section-line">
            <h2>
              {result.total} {result.total === 1 ? 'story' : 'stories'} found
            </h2>
            <span>{sample ? 'SAMPLE EDITION' : 'LIVE FROM SUPACMS'}</span>
          </div>
          {result.items.length ? (
            <JournalCards articles={result.items} />
          ) : (
            <div className="fn-empty">
              <h2>No stories match yet.</h2>
              <p>Try a different phrase or clear the topic filter.</p>
            </div>
          )}
          {result.next_cursor && (
            <Link className="journal-cta" href={'/demo/library?' + next}>
              Next stories →
            </Link>
          )}
          <details className="fn-inspector">
            <summary>The query behind this page</summary>
            <p>
              Use this request with POST /v1/content/query on a connected CMS.
              The sample edition filters the bundled records locally.
            </p>
            <pre>{JSON.stringify(query, null, 2)}</pre>
          </details>
        </>
      )}
    </>
  );
}
