// STUDIO_PORT=4312 node --import tsx scripts/compose-demo.ts [--propose]
import { randomUUID } from 'node:crypto';
import { parseArgs } from 'node:util';
import { createClient } from '../packages/studio/src/demo-sdk.js';

const { values } = parseArgs({ options: { propose: { type: 'boolean' } } });
const port = Number(process.env.STUDIO_PORT ?? 4312);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('Invalid STUDIO_PORT.');
const url = 'http://127.0.0.1:' + port;
const demo = await fetch(url + '/studio-demo', { redirect: 'error' });
if (!demo.ok || (await demo.json()).demo !== true)
  throw Error('Start the disposable Studio demo first.');
const cms = createClient({
  url,
  fetch(input, init) {
    const headers = new Headers(init?.headers);
    headers.set('Origin', url);
    return fetch(input, { ...init, headers });
  },
});

const id = 'story-0';
const tree = await cms.request('get', '/v1/entries/{id}/structure', { path: { id } });
const target = tree.containers.find(c => c.path === '/composition');
if (!target?.add_op || !target.block_types?.includes('columns'))
  throw Error('The composition cannot accept another two-column section.');
function accepts(slot: string, kind: string) {
  return tree.templates.some(
    t =>
      t.path === '/composition/@{key}/' + slot &&
      t.parent_kinds?.includes('columns') &&
      t.block_types?.includes(kind),
  );
}
if (!accepts('left', 'product-grid') || !accepts('right', 'testimonial'))
  throw Error('The current column rules do not support this layout.');
const catalog = await cms.request('get', '/v1/entries', {
  query: { model: 'products', status: 'published', limit: 3 },
});
const products = catalog.items.map(item => item.id);
if (products.length !== 3) throw Error('The demo needs three published products.');

const section = {
  _key: randomUUID(),
  kind: 'columns',
  split: 'Wider left',
  left: [
    {
      _key: randomUUID(),
      kind: 'product-grid',
      heading: 'Ready for the ridge',
      products,
      count: 3,
    },
  ],
  right: [
    {
      _key: randomUUID(),
      kind: 'testimonial',
      quote: 'We packed light and stayed until the first stars came out.',
      author: 'Ridgeline field notes',
    },
  ],
};
const operation =
  target.add_op === 'set'
    ? { op: 'set' as const, path: target.path, value: [section] }
    : { op: 'insert' as const, path: target.path, before: target.blocks[0]?.key, value: section };
const body = {
  title: 'Trail gear and field notes',
  operations: [
    {
      ...tree.proposal,
      operations: [
        operation,
        {
          op: 'set' as const,
          path: '/summary',
          value:
            'Follow the trail above the tree line with a field guide and three essentials for the climb.',
        },
        ...(tree.containers.some(
          c =>
            c.path === '/composition/@trail-pair/left' && c.blocks.some(b => b.key === 'packing'),
        )
          ? [
              {
                op: 'set' as const,
                path: '/composition/@trail-pair/left/@packing/heading',
                value: 'What to pack above the tree line',
              },
            ]
          : []),
      ],
    },
  ],
};
if (!values.propose) {
  console.log(JSON.stringify(body, null, 2));
} else {
  const proposal = await cms.request('post', '/v1/changesets', {
    body,
    idempotencyKey: randomUUID(),
  });
  const review = await cms.request('get', '/v1/changesets/{id}/review', {
    path: { id: proposal.id },
  });
  if (!review.valid || review.state !== 'proposed')
    throw Error('Proposal needs review: ' + JSON.stringify(review.errors));
  console.log(url + '/_review/' + encodeURIComponent(proposal.id) + '/' + encodeURIComponent(id));
}
