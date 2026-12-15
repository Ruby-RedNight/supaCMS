export const features = [
  {
    title: 'References that behave like links',
    icon: 'links',
    text: 'Internal links store entry IDs. Resolve current URLs, preserve redirects after path changes, and expand references against a published or preview revision set.',
    endpoints: ['/v1/content/resolve', '/v1/content/query'],
  },
  {
    title: 'Query the content you need',
    icon: 'search',
    text: 'Nested filters, stable cursor pagination, sorting, field projections, counts, PostgreSQL full-text search, and bounded reference expansion.',
    endpoints: ['/v1/content/query', '/v1/query'],
  },
  {
    title: 'Rich text with real structure',
    icon: 'layers',
    text: 'A Portable Text-compatible profile, link annotations, reusable schema components, and stable block keys. Patch individual fields or move blocks without replacing the document.',
    endpoints: ['/v1/entries/{id}', '/v1/components'],
  },
  {
    title: 'Draft freely. Ship precisely.',
    icon: 'branch',
    text: 'Immutable revisions, atomic changesets, independent approvals, and frozen release previews. Review the exact content that will go live.',
    endpoints: ['/v1/changesets', '/v1/releases', '/v1/preview/query'],
  },
  {
    title: 'A beginning. And an end.',
    icon: 'calendar',
    text: 'Schedule publication and expiration by date and time. Workers recheck authority and revision pointers before changing live content.',
    endpoints: ['/v1/releases/{id}/schedule', '/v1/releases/{id}/expiration'],
  },
  {
    title: 'Every language, on its terms',
    icon: 'languages',
    text: 'Translation groups, explicit locale fallback, and independent revisions and publication for each language. Delivery selects the closest available translation.',
    endpoints: ['/v1/locales', '/v1/entries/{id}/locale'],
  },
  {
    title: 'Agents with boundaries',
    icon: 'shield',
    text: 'Supabase JWT identity mapping, scoped tokens, record ownership, and top-level read/write field grants. A restricted database runtime role keeps DDL outside the API.',
    endpoints: ['/v1/identities', '/v1/credentials/{id}/policy'],
  },
  {
    title: 'An asset library on Supabase',
    icon: 'image',
    text: 'Private uploads, immutable versions, image transforms, asset families, usage lookup, duplicate candidates, and delayed cleanup of abandoned uploads.',
    endpoints: [
      '/v1/asset-families/{id}',
      '/v1/assets/{id}/usage',
      '/v1/assets/{id}',
    ],
  },
  {
    title: 'Keep delivery in sync',
    icon: 'radio',
    text: 'Conditional GETs with ETags, a publication fingerprint for SDK polling subscriptions, and a durable outbox with signed webhooks for builds and invalidation.',
    endpoints: ['/v1/content-version', '/v1/webhooks'],
  },
  {
    title: 'Change models. Keep history.',
    icon: 'archive',
    text: 'Archive and restore records safely. Browse revisions and audit history. Stage content transformations as reviewable, atomic changesets.',
    endpoints: [
      '/v1/entries/{id}/archive',
      '/v1/entries/{id}/history',
      '/v1/migrations/propose',
    ],
  },
  {
    title: 'Move content deliberately',
    icon: 'branch',
    text: 'Export selected drafts and resolved schemas. Import into another environment as a changeset, with explicit revision checks and schema conflict detection.',
    endpoints: ['/v1/environment/export', '/v1/environment/import'],
  },
  {
    title: 'Contracts agents can discover',
    icon: 'code',
    text: 'Generated TypeScript content types and model-specific MCP creation tools. Trusted server hooks normalize or compute content before schema validation.',
    endpoints: ['/v1/models/types', '/v1/models/{id}/contract'],
  },
] as const;
