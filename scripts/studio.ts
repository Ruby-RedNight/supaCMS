import { readFile } from 'node:fs/promises';
import { siteExamples, prints, weekendGuide } from './site-examples.js';
import {
  SupaCMS,
  headerMenuSchema,
  blockContainer,
  submissionModel,
  createSiteFormHandler,
} from '../packages/studio/src/demo-sdk.js';
import { compositionSchema, exampleComposition } from '../packages/studio/src/composition.js';
// Isolated preview only. Never attach this auto-authenticated server to a real project.
import {
  layoutSchema,
  sampleLayout,
  sharedSectionsModel,
  sampleSharedSection,
} from '../packages/studio/src/layout.js';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { randomUUID } from 'node:crypto';
import { startScheduler } from '../src/scheduling.js';
import { createApp } from '../src/app.js';
import { attachCollaboration } from '../src/collaboration.js';
import { issueToken } from '../src/auth.js';
import { connect, migrate } from '../src/db.js';

import { startConnectedStudio } from '../packages/studio/server.js';

if (process.env.STUDIO_AUTH === 'supabase') {
  startConnectedStudio(Number(process.env.STUDIO_PORT || 4312));
} else {
  await startDemo();
}

async function startDemo() {
const db = await connect();
await migrate(db);

const port = Number(process.env.STUDIO_PORT || 4312);
const origin = 'http://127.0.0.1:' + port;
const files = new Map<string, Blob>();
const api = createApp(db, {
  storage: {
    bucket: 'local',
    async upload(path) {
      return { signedUrl: origin + '/files/' + path, token: '', path };
    },
    async info(path) {
      const f = files.get(path)!;
      return { size: f.size, mime: f.type, etag: path };
    },
    async download(path) {
      return origin + '/files/' + path;
    },
  },
});
const seed = new SupaCMS(origin, await issueToken(db, 'seed', ['admin']), async (input, init) =>
  api.request(String(input), init),
);
const post = (path: string, body: unknown) =>
  seed.raw('post', '/v1/' + path, { body, idempotencyKey: randomUUID() });
const title = { type: 'string', minLength: 1, maxLength: 90 };
const body = { type: 'string', maxLength: 6000 };
await post('models', submissionModel);
for (const { id, blob, name } of prints) {
  const asset = await post('assets', {
    id,
    size: blob.size,
    mime_type: blob.type,
    metadata: { name: name + '.svg', alt: name, folder: 'Ridgeline' },
  });
  files.set(asset.path, blob);
  await post('assets/' + id + '/finalize', {});
}
await post('models', sharedSectionsModel);
await post('entries', {
  id: 'shared-trail',
  model: sharedSectionsModel.id,
  data: sampleSharedSection,
});
await post('entries/shared-trail/publish', { revision: 1, expected_published_revision: null });
await post('models', {
  id: 'products',
  title: 'Products',
  ui: { title_field: 'title' },
  schema: {
    type: 'object',
    additionalProperties: false,
    required: ['title', 'detail', 'icon'],
    properties: {
      title,
      detail: { type: 'string' },
      icon: { type: 'string', enum: ['pack', 'flask', 'shell'] },
    },
  },
});
for (const [id, title, detail, icon] of [
  ['summit-pack', 'Summit pack', '24 L · Moss', 'pack'],
  ['ridge-flask', 'Ridge flask', '750 ml · Clay', 'flask'],
  ['coast-shell', 'Coast shell', 'Windproof · Slate', 'shell'],
]) {
  await post('entries', { id, model: 'products', data: { title, detail, icon } });
  await post('entries/' + id + '/publish', { revision: 1, expected_published_revision: null });
}
await post('models', {
  id: 'articles',
  title: 'Articles',
  ui: {
    title_field: 'title',
    field_order: [
      'title',
      'category',
      'summary',
      'cover',
      'lead',
      'body',
      'sections',
      'blocks',
      'composition',
      'layout',
      'image',
      'author',
    ],
  },
  schema: {
    type: 'object',
    additionalProperties: false,
    required: ['title', 'category', 'summary', 'body', 'cover'],
    properties: {
      title,
      category: { type: 'string', enum: ['Field guide', 'Travel notes', 'Essay', 'Interview'] },
      summary: { type: 'string', maxLength: 240 },
      cover: { type: 'string', enum: ['Alpine lake', 'Amber coast', 'Blue hour', 'Pine valley'] },
      body,
      image: { type: 'string', 'x-cms-asset': true },
      author: { type: 'string', 'x-cms-reference': 'authors' },
      sections: { 'x-cms-richtext': true },
      composition: compositionSchema,
      layout: layoutSchema,
      lead: blockContainer({
        title: 'Lead',
        region: 'lead',
        allow: ['quote', 'callout'],
        maxItems: 1,
      }),
      blocks: blockContainer({ region: 'body' }),
      closing: blockContainer({
        title: 'Closing notes',
        region: 'end',
        allow: ['text', 'heading'],
        maxItems: 4,
        children: { title: 'Notes', allow: ['text', 'quote'], maxItems: 3 },
      }),
    },
  },
});
await post('models', {
  id: 'authors',
  title: 'Authors',
  ui: { title_field: 'name' },
  schema: { type: 'object', required: ['name'], properties: { name: title, biography: body } },
});
await post('models', {
  id: 'settings',
  title: 'Site settings',
  kind: 'singleton',
  schema: {
    type: 'object',
    properties: { title, description: body, navigation: headerMenuSchema },
  },
});
for (const id of ['en', 'fr', 'es'])
  await seed.raw('put', '/v1/locales/{id}', {
    path: { id },
    body: { fallback: id === 'en' ? null : 'en' },
    idempotencyKey: randomUUID(),
  });
const stories = [
  [
    'Above the tree line',
    'Alpine lake',
    'Field guide',
    'A quiet route through the high country, where the last of the pines give way to open sky.',
    'We left the trailhead just before dawn. By the time we reached the water, the first light had found the peaks on the far side of the lake.\n\nUp here the trail is marked by small towers of stone. Stop at the pass and look back before you cross.',
  ],
  [
    'A slower kind of travel',
    'Amber coast',
    'Essay',
    'Following the coast without a timetable.',
    'The old road still follows the sea. We took the long way around the headland.',
  ],
  [
    'The last light of summer',
    'Blue hour',
    'Travel notes',
    'A notebook from a week of late sunsets.',
    'We watched the last ferry cross the bay.',
  ],
  [
    'Into the cedar forest',
    'Pine valley',
    'Field guide',
    'Walking beneath the oldest trees in the valley.',
    'The first mile winds along the river before climbing through the cedars.',
  ],
  [
    'Notes from the north',
    'Blue hour',
    'Travel notes',
    'A long weekend on the edge of winter.',
    'By November the boats were already ashore.',
  ],
  [
    'Where the river turns',
    'Alpine lake',
    'Essay',
    'Returning to the water after ten years.',
    'The bank has moved since I was a child.',
  ],
  [
    'Life on the trail',
    'Amber coast',
    'Interview',
    'A conversation with a backcountry ranger.',
    'The first question was about her earliest memory of the mountains.',
  ],
];
for (const [i, [headline, cover, category, summary, text]] of stories.entries()) {
  const id = 'story-' + i;
  const extra =
    i === 0
      ? {
          composition: exampleComposition,
          layout: sampleLayout,
          sections: [
            'The final ascent',
            'Follow the cairns until the ridge opens up. On a clear morning you can see the lake from here.',
          ].map((value, index) => ({
            _key: 'section-' + index,
            _type: 'block',
            style: index ? 'normal' : 'h2',
            markDefs: [],
            children: [{ _key: 'line-' + index, _type: 'span', marks: [], text: value }],
          })),
        }
      : i === 1
        ? { layout: [{ ...sampleLayout[1], _key: 'travel-footer' }] }
        : i === 6
          ? { composition: siteExamples }
          : {};
  await post('entries', {
    id,
    model: 'articles',
    data: {
      title: headline,
      cover,
      category,
      summary: i === 0 ? 'A walk through the high country.' : summary,
      body: text,
      ...extra,
    },
  });
  if (i === 5)
    await seed.raw('put', '/v1/entries/{id}/locale', {
      path: { id },
      body: { locale: 'en', translation_key: id, expected_revision: 1 },
      idempotencyKey: randomUUID(),
    });
  if (i % 3 !== 2)
    await post('entries/' + id + '/publish', { revision: 1, expected_published_revision: null });
  if (i === 0 || i === 4)
    await seed.raw('put', '/v1/entries/' + id, {
      body: {
        expected_revision: 1,
        data: {
          title: headline,
          cover,
          category,
          summary,
          ...extra,
          body: text + '\n\nPack a warm layer for the walk back.',
        },
      },
      idempotencyKey: randomUUID(),
    });
}
await post('entries', {
  id: 'maya-chen',
  model: 'authors',
  data: {
    name: 'Maya Chen',
    biography:
      'Maya is a writer and trail guide based at Ridge Lake. She draws pocket maps of the valley and leads early morning bird walks from the ferry landing.',
  },
});
await post('entries/maya-chen/publish', { revision: 1, expected_published_revision: null });
await post('entries', { id: 'ridge-weekend', model: 'articles', data: weekendGuide });
await post('entries/ridge-weekend/publish', { revision: 1, expected_published_revision: null });
await post('entries', {
  model: 'settings',
  data: {
    title: 'Ridgeline',
    description: 'An independent outdoor journal.',
    navigation: [
      {
        _key: 'main',
        kind: 'navigation',
        label: 'Main navigation',
        items: [
          {
            _key: 'journal',
            kind: 'link',
            label: 'Journal',
            href: { _type: 'link', kind: 'internal', entry: 'story-0' },
          },
          {
            _key: 'travel',
            kind: 'link',
            label: 'Travel notes',
            href: { _type: 'link', kind: 'internal', entry: 'story-1' },
          },
          {
            _key: 'life',
            kind: 'link',
            label: 'Life on the trail',
            href: { _type: 'link', kind: 'internal', entry: 'story-6' },
          },
          {
            _key: 'explore',
            kind: 'submenu',
            label: 'Explore',
            links: [
              {
                _key: 'weekend',
                kind: 'link',
                label: 'Weekend guide',
                href: { _type: 'link', kind: 'internal', entry: 'ridge-weekend' },
              },
              {
                _key: 'pack',
                kind: 'link',
                label: 'Summit pack',
                href: { _type: 'link', kind: 'internal', entry: 'summit-pack' },
              },
              {
                _key: 'writer',
                kind: 'link',
                label: 'Meet the writer',
                href: { _type: 'link', kind: 'internal', entry: 'maya-chen' },
              },
            ],
          },
        ],
      },
    ],
  },
});
await post('entries/settings/publish', { revision: 1, expected_published_revision: null });
const editor = await issueToken(db, 'demo-editor', [
  'content:read',
  'content:write',
  'content:publish',
  'asset:read',
  'asset:write',
  'schema:write',
]);
const formClient = new SupaCMS(
  origin,
  await issueToken(db, 'form-writer', ['content:write'], [submissionModel.id]),
  async (input, init) => api.request(String(input), init),
);
const app = new Hono();
app.use('*', async (c, next) => {
  if (
    c.req.header('Host') !== '127.0.0.1:' + port ||
    (c.req.header('Origin') && c.req.header('Origin') !== origin) ||
    (c.req.method !== 'GET' && c.req.header('Origin') !== origin)
  )
    return c.text('Local Studio only', 403);
  await next();
  c.header('Cache-Control', 'no-store');
  c.header('X-Frame-Options', 'DENY');
});
app.put('/files/*', async c => {
  const path = c.req.path.slice(7);
  if (
    !/^cms\/[\w-]+\/[a-f0-9-]+$/.test(path) ||
    files.has(path) ||
    Number(c.req.header('Content-Length') || Infinity) > 52428800
  )
    return c.text('Invalid upload', 400);
  const blob = await c.req.blob();
  if (files.has(path) || blob.size > 52428800) return c.text('Invalid upload', 400);
  files.set(path, blob);
  return c.json({ ok: true });
});
app.get('/files/*', c => {
  const f = files.get(c.req.path.slice(7));
  if (!f) return c.notFound();
  return new Response(f, {
    headers: {
      'Content-Disposition': 'attachment',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'X-Content-Type-Options': 'nosniff',
    },
  });
});
app.get('/demo-preview/:id/context', c => c.json({ session: c.req.param('id') }));
app.post('/demo-preview/:id/version', async c => {
  const entry = await seed.raw('get', '/v1/entries/{id}', { path: { id: c.req.param('id') } });
  return c.json({ version: entry.revision });
});
app.post('/demo-preview/:id/exit', c =>
  c.redirect('/#entry=' + encodeURIComponent(c.req.param('id')), 303),
);
app.post('/supacms/forms', async c => {
  const model = c.req.query('model') ?? 'articles';
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(model)) return c.text('Unknown model', 400);
  const contract = await seed.raw('get', '/v1/models/{id}/contract', { path: { id: model } });
  const props = contract.input_schema.properties.data.properties;
  const fields = Object.keys(props).filter(key =>
    props[key].items?.['x-cms-ui']?.blocks?.some((b: { id: string }) => b.id === 'form'),
  );
  return createSiteFormHandler(formClient, { origin, fields: { [model]: fields } })(c.req.raw);
});
app.get('/studio-demo', c => c.json({ demo: true, prettyPaths: true }));
app.all('/v1/*', c => {
  const req = new Request(c.req.raw);
  if (!c.req.path.startsWith('/v1/content/')) req.headers.set('Authorization', 'Bearer ' + editor);
  return api.fetch(req);
});
const delivery = seed.content();
async function pageShell(id: string, mode: 'published' | 'draft' | 'review', proposal?: string) {
  const html = await readFile('./packages/studio/dist/index.html', 'utf8');
  return html.replace(
    '<head>',
    `<head><meta name="supacms-page" content="${encodeURIComponent(id)}" data-mode="${mode}" data-proposal="${encodeURIComponent(proposal ?? '')}">`,
  );
}
app.get('/_edit/:id', async c => c.html(await pageShell(c.req.param('id'), 'draft')));
app.get('/_review/:proposal/:id', async c =>
  c.html(await pageShell(c.req.param('id'), 'review', c.req.param('proposal'))),
);
app.get('/', async (c, next) => {
  const id = c.req.query('demo-site');
  if (!id) return next();
  const proposal = c.req.query('proposal');
  if (proposal)
    return c.redirect('/_review/' + encodeURIComponent(proposal) + '/' + encodeURIComponent(id));
  if (c.req.query('published') !== '1') return c.redirect('/_edit/' + encodeURIComponent(id));
  const page = await delivery.get(id).catch(() => null);
  return page?.url && page.url !== '/' ? c.redirect(page.url) : c.notFound();
});
app.use('*', serveStatic({ root: './packages/studio/dist' }));
app.get('*', async c => {
  const path = new URL(c.req.url).pathname;
  try {
    const resolved = await delivery.resolve(path);
    if (resolved.redirect || path !== resolved.path) return c.redirect(resolved.path, 308);
    return c.html(await pageShell(resolved.entry.id, 'published'));
  } catch (error) {
    if (error instanceof Error && 'status' in error && [404, 422].includes(Number(error.status)))
      return c.notFound();
    throw error;
  }
});
const scheduler = startScheduler(db);
const server = serve({ fetch: app.fetch, hostname: '127.0.0.1', port }, () =>
  console.log([
    'Studio demo (temporary data): ' + origin,
    'Edit your first story: ' + origin + '/#entry=story-1',
    'Change the title → Save draft → Changes → Publish.',
    'Only this local project changes. Ctrl+C discards the demo.',
  ].join('\n')),
);
const closeCollaboration = attachCollaboration(server, db, {
  origins: [],
  demo: { origin, token: editor },
});
for (const signal of ['SIGTERM', 'SIGINT'])
  process.on(signal, () => {
    closeCollaboration();
    server.close(async () => {
      await scheduler.stop();
      await db.close();
      process.exit(0);
    });
  });
}
