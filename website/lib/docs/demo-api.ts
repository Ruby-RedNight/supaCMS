export const demoRecipes = [
  {
    id: 'query',
    title: 'Find articles',
    method: 'POST',
    path: '/v1/content/query',
    body: {
      model: 'journal-article',
      where: { path: '/category', op: 'eq', value: 'Architecture' },
      expand: 1,
    },
    explanation:
      'Filter the live published Fieldnotes articles and include referenced records.',
  },
  {
    id: 'read',
    title: 'Read one entry',
    method: 'GET',
    path: '/v1/content/content-without-the-chrome',
    explanation:
      'A published immutable revision, with its structured blocks and internal links.',
  },
  {
    id: 'links',
    title: 'Resolve rich-text links',
    method: 'POST',
    path: '/v1/content/query',
    body: { model: 'journal-article', expand: 1 },
    explanation:
      'Inspect the links map: internal entry IDs become routes in the published database.',
  },
  {
    id: 'route',
    title: 'Resolve a route',
    method: 'POST',
    path: '/v1/content/resolve',
    body: { path: '/demo/content-without-the-chrome' },
    explanation: 'Find the published record that owns this URL.',
  },
  {
    id: 'missing',
    title: 'See a real error',
    method: 'GET',
    path: '/v1/content/not-a-real-entry',
    explanation: 'Missing published content returns a structured 404.',
  },
] as const;
