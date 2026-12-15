import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createClient } from '@supacms/client';
import { renderSiteBlocks } from '@supacms/client/blocks';
import { createSiteFormHandler } from '@supacms/client/server';

const entry = {
  id: 'event',
  model: 'events',
  revision: 4,
  data: {
    main: [
      {
        kind: 'navigation',
        _key: 'n',
        label: 'Read',
        items: [{ kind: 'link', label: 'Unsafe', href: 'javascript:alert(1)' }],
      },
      {
        kind: 'cta',
        _key: 'c',
        heading: '<script>alert(1)</script>',
        label: 'Go',
        href: '/go?a=1&b=2',
        target: '_blank',
      },
      {
        kind: 'faq',
        _key: 'f',
        questions: [{ kind: 'question', _key: 'q', question: 'Where?', answer: '<em>Here</em>' }],
      },
      {
        kind: 'carousel',
        _key: 'g',
        slides: ['a', 'b'].map(_key => ({
          _key,
          kind: 'slide',
          image: 'photo',
          alt: '" onload="bad',
        })),
      },
      {
        kind: 'form',
        _key: 'contact',
        heading: 'RSVP',
        fields: [{ kind: 'input', _key: 'name', label: 'Full name', type: 'text', required: true }],
        submitLabel: 'Save',
        success: 'Thanks!',
      },
      { kind: 'custom', _key: 'x' },
    ],
  },
};
test('portable renderer escapes values, scopes preview and reuses signed assets', async () => {
  const urls = [];
  const cms = createClient({
    url: 'https://cms.test',
    token: 'private',
    fetch: async (url, init) => {
      urls.push(String(url));
      assert.doesNotMatch(JSON.stringify(init), /private/);
      return Response.json({ url: 'https://assets.test/photo?x=1&y=2' });
    },
  });
  const html = await renderSiteBlocks(cms.content(), entry, 'main', { renderCustom: () => '<hr>' });
  assert.equal(urls.length, 1);
  assert.match(urls[0], /content\/assets\/photo\/url/);
  assert.doesNotMatch(html, /javascript:|<script>|" onload=|<em>|demo-|data-cms-entry/);
  for (const snippet of [
    '<hr>',
    '&lt;script&gt;',
    '/go?a=1&amp;b=2',
    'noopener noreferrer',
    '<details data-child="q"><summary>Where?</summary>',
    'https://assets.test/photo?x=1&amp;y=2',
    'action="/supacms/forms"',
    'name="field" value="main"',
  ])
    assert.ok(html.includes(snippet), snippet);
  const preview = await renderSiteBlocks(cms.preview('preview-token'), entry, 'main');
  assert.match(urls[1], /preview\/assets/);
  assert.match(preview, /data-cms-entry="event" data-cms-field="\/main"/);
  assert.doesNotMatch(preview, /<form |preview-token/);
  await assert.rejects(
    renderSiteBlocks(cms.content(), entry, 'main', { formAction: '//bad.test' }),
  );
  await assert.rejects(
    renderSiteBlocks(cms.content(), entry, 'main', { assetUrl: () => 'javascript:bad' }),
  );
});

test('Fetch handler binds writes to allowed published definitions and rejects invalid requests', async () => {
  const writes = [];
  const client = createClient({
    url: 'https://cms.test',
    token: 'writer',
    fetch: async (url, init) => {
      if (init.method.toUpperCase() === 'GET') {
        assert.equal(new Headers(init.headers).has('Authorization'), false);
        return Response.json(entry);
      }
      writes.push(JSON.parse(init.body));
      return Response.json({});
    },
  });
  const origin = 'https://events.test';
  const handler = createSiteFormHandler(client, { origin, fields: { events: ['main'] } });
  const params = {
    page: 'event',
    revision: '4',
    field: 'main',
    block: 'contact',
    'answer.name': ' Visitor ',
  };
  function send(overrides = {}, site = origin, handlerFn = handler) {
    return handlerFn(
      new Request(origin + '/supacms/forms', {
        method: 'POST',
        headers: { Origin: site },
        body: new URLSearchParams({ ...params, ...overrides }),
      }),
    );
  }
  assert.equal((await send({}, 'https://other.test')).status, 403);
  assert.equal(
    (await send({}, origin, createSiteFormHandler(client, { origin, fields: { other: ['main'] } })))
      .status,
    422,
  );
  for (const invalid of [
    { field: 'other' },
    { revision: '3' },
    { 'answer.name': '' },
    { 'answer.extra': 'no' },
    { block: 'x' },
  ])
    assert.equal((await send(invalid)).status, 422);
  assert.equal(writes.length, 0);
  assert.equal(await (await send()).text(), 'Thanks!');
  assert.equal(writes[0].model, 'form-submissions');
  assert.deepEqual(writes[0].data.answers, [
    { _key: 'name', label: 'Full name', value: 'Visitor' },
  ]);
});

test('standalone layout, linked sections, groups and model-defined blocks', async () => {
  const { compositionContainer, layoutSchema, sharedSectionsModel } =
    await import('@supacms/client/blocks');
  const { createBlockRegistry } = await import('@supacms/client');
  assert.equal(layoutSchema.items.properties.reference['x-cms-reference'], sharedSectionsModel.id);
  assert.ok(!compositionContainer().items.properties.kind.enum.includes('product-grid'));
  assert.equal(
    compositionContainer('books').items.properties.products.items['x-cms-reference'],
    'books',
  );
  const schema = createBlockRegistry([
    {
      id: 'event-card',
      name: 'Event card',
      fields: { venue: { type: 'string', title: 'Location' }, accessible: { type: 'boolean' } },
    },
  ]).container();
  const reads = [];
  const cms = createClient({
    url: 'https://example.org',
    fetch: async url => {
      reads.push(String(url));
      return Response.json({
        data: { section: { kind: 'quote', body: 'Linked & shared' }, title: 'Travel <guide>' },
      });
    },
  });
  const page = {
    id: 'event',
    revision: 1,
    data: {
      agenda: [
        {
          _key: 'columns',
          kind: 'columns',
          left: [{ _key: 'feature', kind: 'feature', heading: 'About' }],
          right: [{ _key: 'testimonial', kind: 'testimonial', quote: 'Wonderful!' }],
        },
        { _key: 'products', kind: 'product-grid', products: ['book', 'other'] },
        {
          _key: 'group',
          kind: 'group',
          children: [{ _key: 'intro', kind: 'heading', text: 'Upcoming dates' }],
        },
        { _key: 'shared', kind: 'shared', reference: 'note' },
        { _key: 'custom', kind: 'event-card', venue: '<script>', accessible: false },
      ],
    },
  };
  const html = await renderSiteBlocks(cms.content(), page, 'agenda', { schema });
  for (const part of [
    'About',
    'Wonderful!',
    'Upcoming dates',
    'Linked &amp; shared',
    'Travel &lt;guide&gt;',
    'Location',
    '&lt;script&gt;',
    '<dd>false</dd>',
  ])
    assert.ok(html.includes(part), part);
  assert.equal(reads.length, 3);
  assert.ok(reads.every(url => url.includes('/v1/content/')));
  assert.doesNotMatch(html, /demo-|<script>/);
});

test('entry destinations follow visible routes, preserve fragments, and fail closed', async () => {
  let path = '/before',
    reads = 0;
  const client = createClient({
    url: 'https://site.example',
    fetch: async url => {
      reads++;
      if (String(url).endsWith('/missing'))
        return Response.json({ message: 'Missing' }, { status: 404 });
      return Response.json({ id: 'story', url: path, data: {} });
    },
  });
  const href = { _type: 'link', kind: 'internal', entry: 'story', fragment: 'q&a' };
  const row = { kind: 'link', _key: 'a', label: 'Read', href };
  const page = {
    id: 'home',
    revision: 1,
    data: {
      menu: [
        {
          kind: 'navigation',
          _key: 'main',
          items: [row, { _key: 'more', kind: 'submenu', label: 'More', links: [row] }],
        },
        { ...row, kind: 'cta', _key: 'c' },
        {
          ...row,
          kind: 'cta',
          _key: 'missing',
          label: 'Unavailable',
          href: { ...href, entry: 'missing' },
        },
      ],
    },
  };
  const render = () => renderSiteBlocks(client.content(), page, 'menu');
  const html = await render();
  assert.equal((html.match(/href="\/before#q%26a"/g) || []).length, 3);
  assert.equal(reads, 2);
  assert.match(html, /<span>Unavailable<\/span>/);
  path = '/after';
  assert.match(await render(), /href="\/after#q%26a"/);
  path = 'javascript:alert(1)';
  assert.doesNotMatch(await render(), /href=|javascript/);
});

test('only the first link to the current page is active in each navigation', async () => {
  const menu = {
    kind: 'navigation',
    _key: 'primary',
    label: 'Main',
    items: [
      { kind: 'link', _key: 'first', label: 'Journal', href: '/journal' },
      { kind: 'link', _key: 'second', label: 'Also here', href: '/journal' },
    ],
  };
  const html = await renderSiteBlocks(
    createClient({ url: 'https://cms.test' }).content(),
    { ...entry, data: { main: [menu] } },
    'main',
    { currentUrl: 'https://site.test/journal' },
  );
  assert.match(html, /aria-current="page">Journal/);
  assert.equal(html.match(/aria-current=/g)?.length, 1);
});

test('renders native form controls and escapes published choices', async () => {
  const fields = ['radio', 'select', 'date', 'number'].map(type => ({
    kind: 'input',
    _key: type,
    type,
    label: 'Answer',
    required: true,
    choices: 'Rain\nWind & "<sun>"',
  }));
  const html = await renderSiteBlocks(
    createClient({ url: 'https://example.invalid' }).content(),
    {
      id: 'p',
      revision: 1,
      data: { main: [{ kind: 'form', _key: 'f', heading: 'Notes', fields, submitLabel: 'Save' }] },
    },
    'main',
  );
  assert.match(html, /<select name="answer.select" required>/);
  assert.match(html, /<legend>Answer \*<\/legend>/);
  assert.equal(html.match(/type="radio" name="answer.radio" required/g).length, 2);
  assert.match(html, /Wind &amp; &quot;&lt;sun&gt;&quot;/);
  assert.doesNotMatch(html, /<sun>/);
  assert.match(html, /type="date" name="answer.date"/);
  assert.match(html, /type="number" name="answer.number" required step="any"/);
});
