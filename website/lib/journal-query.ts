export const categories = ['Architecture', 'Workflow', 'Engineering'] as const;
export function journalQuery(params: {
  q?: string;
  category?: string;
  after?: string;
  author?: string;
}) {
  const q = (params.q ?? '').trim().slice(0, 150);
  const category = categories.find((c) => c === params.category);
  const filters = [];
  if (category) filters.push({ path: '/category', op: 'eq', value: category });
  if (params.author)
    filters.push({ path: '/author', op: 'eq', value: params.author });
  return {
    model: 'journal-article',
    limit: 6,
    order: [{ path: '/date', direction: 'desc' }],
    ...(q ? { search: q } : {}),
    ...(filters.length
      ? { where: filters.length === 1 ? filters[0] : { and: filters } }
      : {}),
    ...(params.after && params.after.length <= 4000
      ? { after: params.after }
      : {}),
  };
}
