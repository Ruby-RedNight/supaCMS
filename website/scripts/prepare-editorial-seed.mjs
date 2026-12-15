import { readFile, writeFile } from 'node:fs/promises';
import { features } from '../lib/features.ts';
const guides = JSON.parse(
  await readFile(new URL('../content/guides.json', import.meta.url), 'utf8'),
);
const keys = [
  'links',
  'queries',
  'rich-text',
  'releases',
  'scheduling',
  'localization',
  'permissions',
  'assets',
  'delivery',
  'history',
  'portability',
  'agent-contracts',
];
const guideKeys = [
  'links',
  'queries',
  'links',
  'publishing',
  'publishing',
  'access',
  'access',
  'assets',
  'assets',
  'migrations',
  'migrations',
  'agents',
];
const howtos = [
  [
    'Declare a link field',
    '{"x-cms-link":{"models":["article"]}}',
    'Store an internal link as {"_type":"link","kind":"internal","entry":"target-id"}. A route field on the target uses x-cms-path:true. Query with expand:1 to obtain the included record and resolved href. Publish related drafts together if neither is live.',
  ],
  [
    'Query only what you need',
    '{"model":"article","where":{"path":"/category","op":"eq","value":"Engineering"},"select":["/title"],"limit":25}',
    'POST to /v1/content/query for published entries or /v1/query for private drafts. Use the returned next_cursor as after with the identical query. Add expand and include when you need linked records.',
  ],
  [
    'Patch a stable block',
    '{"expected_revision":2,"operations":[{"op":"set","path":"/blocks/@intro/text","value":"A better introduction"}]}',
    'Declare x-cms-keyed:true on your block array. Give every block a unique _key. The patch addresses that key, so moving the block does not invalidate the edit path. x-cms-richtext:true creates the Portable Text profile for linked text.',
  ],
  [
    'Stage exact revisions',
    '{"id":"launch","entries":[{"entry":"welcome","revision":2,"expected_published_revision":1}]}',
    'POST to /v1/releases after committing drafts. Inspect the release and create a snapshot preview. POST {} to its publish endpoint only after review. Changesets can update up to 50 records atomically.',
  ],
  [
    'Schedule publication',
    '{"scheduled_for":"2030-06-01T09:00:00-05:00","expected_version":0}',
    'POST to /v1/releases/{id}/schedule with a future time and explicit offset. Schedule expiration separately after the publication time. Run the durable scheduler continuously and inspect failed jobs before retrying.',
  ],
  [
    'Assign a translation',
    '{"locale":"fr","translation_key":"welcome-page","expected_revision":1}',
    'Configure en and fr with /v1/locales/{code}, then assign separate unpublished entries to the same translation_key. Query with locale:"fr",fallback:true. Assign language before preview creation; the assignment is immutable.',
  ],
  [
    'Apply an agent policy',
    '{"policy":{"own_only":true,"read_fields":["title","body"],"write_fields":["title","body"]}}',
    'An admin PUTs this policy to /v1/credentials/{id}/policy. Model grants restrict which models the identity can access; own_only restricts records. Field grants cover top-level fields. Publicly published content is still public.',
  ],
  [
    'Reserve an asset version',
    '{"id":"hero-v1","mime_type":"image/png","size":1024}',
    'POST to /v1/assets, request its upload-url, upload bytes to Supabase Storage, then finalize. Reference the immutable asset ID from an x-cms-asset field. Add ready versions to an asset family with expected_version.',
  ],
  [
    'Read the current publication fingerprint',
    'GET /v1/content-version',
    'The SDK subscribe method polls this fingerprint, then your application refetches affected content. Public GETs also support ETags and conditional revalidation. Use signed webhooks when you need durable event delivery.',
  ],
  [
    'Archive an unused draft',
    '{"expected_revision":3}',
    'POST to /v1/entries/{id}/archive. Unpublish first, and remove active incoming references. /unarchive checks reference integrity again. /history returns immutable revisions; /restore copies a historical revision into a new draft.',
  ],
  [
    'Export selected content',
    '{"entries":["welcome","about"]}',
    'POST to /v1/environment/export. Import the returned bundle with explicit destination expected_revisions. Import stages a changeset; it does not publish. Resolve schema conflicts deliberately. Bundles are not database backups.',
  ],
  [
    'Discover a model contract',
    'GET /v1/models/article/contract',
    'Use the actual model schema before generating content. /v1/models/types generates TypeScript. The MCP server creates model-specific creation tools at startup and revalidates every invocation through the HTTP API.',
  ],
];
const entries = guides.map((g) => ({
  id: 'guide-' + g.slug,
  model: 'site-guide',
  data: { ...g, route: '/docs/' + g.slug },
}));
features.forEach((f, i) => {
  const [heading, example, instructions] = howtos[i];
  entries.push({
    id: 'feature-' + keys[i],
    model: 'site-feature',
    data: {
      ...f,
      slug: keys[i],
      route: '/features/' + keys[i],
      guide: 'guide-' + guideKeys[i],
      body: `## What it does\n${f.text}\n\n## ${heading}\n${instructions}\n\n\`\`\`${example.startsWith('{') ? 'json' : 'http'}\n${example}\n\`\`\`\n\n## Call the API\n${f.endpoints.map((p) => '- ' + p).join('\n')}\n\nManagement mutations require the endpoint’s documented scope and Idempotency-Key. Read the current revision or resource version before changing it. The API reference contains the full request and response schema.\n\n## Try it and go deeper\n[Open the runnable playground](/playground). For the complete workflow and current boundaries, read [${guides.find((g) => g.slug === guideKeys[i]).title}](/docs/${guideKeys[i]}).`,
    },
  });
});
entries.push({
  id: 'site-home',
  model: 'site-home',
  data: {
    hero_first: 'The editorial layer',
    hero_second: 'for Supabase.',
    hero_description:
      'Give your team a place to draft, review and publish. Your content lives in your Supabase project, alongside the rest of your app.',
    system_title: 'From a headline to a whole site',
    system_description:
      'Linked content, precise queries, safe publication, and discoverable contracts. All through the API.',
    features: keys.map((k) => 'feature-' + k),
    guides: guides.map((g) => 'guide-' + g.slug),
    api_title: 'Bring your own tools',
    api_description:
      'Give a script or an agent permission to propose edits. A reviewer can accept a single change and leave the rest of the page alone.',
    demo_title: 'The content is real. So is the separation.',
    demo_description:
      'A small publication, powered by live published supaCMS records. Read an article. Open its JSON. See where content ends and the frontend begins.',
  },
});
const str = { type: 'string' },
  base = (properties, required = Object.keys(properties)) => ({
    type: 'object',
    additionalProperties: false,
    properties,
    required,
  });
const models = [
  {
    id: 'site-guide',
    schema: base({
      slug: str,
      title: str,
      summary: str,
      body: str,
      route: { type: 'string', 'x-cms-path': true },
    }),
  },
  {
    id: 'site-feature',
    schema: base({
      slug: str,
      title: str,
      text: str,
      icon: str,
      endpoints: { type: 'array', items: str },
      body: str,
      route: { type: 'string', 'x-cms-path': true },
      guide: { type: 'string', 'x-cms-reference': 'site-guide' },
    }),
  },
  {
    id: 'site-home',
    schema: base(
      Object.fromEntries(
        Object.keys(entries.at(-1).data).map((k) => [
          k,
          k === 'features' || k === 'guides'
            ? {
                type: 'array',
                items: {
                  type: 'string',
                  'x-cms-reference':
                    k === 'features' ? 'site-feature' : 'site-guide',
                },
              }
            : str,
        ]),
      ),
    ),
  },
];
await writeFile(
  new URL('../content/editorial-seed.json', import.meta.url),
  JSON.stringify({ models, entries }, null, 2) + '\n',
);
