import { categories } from './journal-query.ts';
import type { Article, RecordEntry } from './content-model.ts';
export function filterStories(
  articles: RecordEntry<Article>[],
  {
    q = '',
    category = '',
    author = '',
  }: {
    q?: string;
    category?: string;
    author?: string;
  },
) {
  const items = articles
    .filter(
      ({ data }) =>
        (!author || data.author === author) &&
        (!categories.some((c) => c === category) ||
          data.category === category) &&
        JSON.stringify([data.title, data.summary, data.body])
          .toLowerCase()
          .includes(q.trim().toLowerCase()),
    )
    .sort((a, b) => b.data.date.localeCompare(a.data.date));
  return { items, total: items.length };
}
