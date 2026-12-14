import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  blockContainer,
  createBlockRegistry,
  defineBlock,
  registeredBlockFields,
} from '../dist/sdk.js';

const products = defineBlock({
  id: 'product-grid',
  name: 'Product grid',
  fields: {
    title: { type: 'string', maxLength: 120 },
    entries: {
      type: 'array',
      items: { type: 'string', 'x-cms-reference': 'products' },
      maxItems: 6,
      uniqueItems: true,
    },
    columns: { type: 'integer', enum: [2, 3, 4], default: 3 },
  },
  required: ['entries'],
  render(row, context) {
    return row.entries.map(id => context.products[id]);
  },
});
const testimonial = defineBlock({
  id: 'testimonial',
  name: 'Testimonial',
  fields: { title: { type: 'string', maxLength: 42 }, quote: { type: 'string' } },
  required: ['title', 'quote'],
});
const registry = createBlockRegistry([products, testimonial]);

test('registered variants resolve from portable JSON while rendering stays local', () => {
  const field = registry.container({
    title: 'Landing page',
    region: 'main',
    allow: ['testimonial', 'product-grid'],
    maxItems: 8,
  });
  const serialized = JSON.stringify(field);
  assert.doesNotMatch(serialized, /render|context/);
  const { items } = JSON.parse(serialized);
  assert.deepEqual(items.properties.kind.enum, ['testimonial', 'product-grid']);
  assert.deepEqual(items['x-cms-ui'].blocks[0], {
    id: 'testimonial',
    name: 'Testimonial',
    fields: ['title', 'quote'],
    required: ['title', 'quote'],
  });
  const resolved = registeredBlockFields(items, 'product-grid');
  assert.deepEqual(resolved.fields, products.fields);
  assert.deepEqual(registeredBlockFields(items, 'testimonial').fields, testimonial.fields);
  assert.equal(registeredBlockFields(items, 'unknown'), undefined);
  assert.equal(registeredBlockFields({ type: 'string' }, 'text'), undefined);
  assert.equal(registry.get('product-grid'), products);
  assert.deepEqual(
    registry.render(
      { _key: 'a', kind: 'product-grid', entries: ['a', 'b'] },
      { products: { a: 'First', b: 'Second' } },
    ),
    ['First', 'Second'],
  );
  assert.equal(registry.render({ _key: 'b', kind: 'testimonial' }), undefined);
  assert.equal(registry.render({ _key: 'c', kind: 'unknown' }), undefined);
});

test('nested lists keep distinct restrictions and each emitted model is independent', () => {
  const columns = defineBlock({
    id: 'columns',
    name: 'Columns',
    fields: {
      left: registry.container({ allow: ['product-grid'], minItems: 1, maxItems: 2 }),
      right: blockContainer({ allow: ['text', 'quote'], maxItems: 4 }),
    },
    required: ['left', 'right'],
  });
  const page = createBlockRegistry([columns, products]).container({ allow: ['columns'] });
  const { left, right } = registeredBlockFields(page.items, 'columns').fields;
  assert.equal(left.maxItems, 2);
  assert.equal(left.minItems, 1);
  assert.equal(registeredBlockFields(left.items, 'testimonial'), undefined);
  assert.deepEqual(right.items.properties.kind.enum, ['text', 'quote']);
  assert.equal(right.maxItems, 4);
  left.items.properties.kind.enum.push('other');
  assert.deepEqual(columns.fields.left.items.properties.kind.enum, ['product-grid']);
  assert.ok(!Object.hasOwn(page.items.properties, 'entries'));
});

test('definition and placement errors are rejected before model submission', () => {
  assert.throws(() => createBlockRegistry([products, products]), /Duplicate block/);
  assert.throws(() => registry.container({ allow: ['unknown'] }), /Unregistered block/);
  assert.throws(() => registry.container({ allow: ['testimonial', 'testimonial'] }), /distinct/);
  assert.throws(() => registry.container({ allow: [] }), /distinct/);
  assert.throws(() => registry.container({ minItems: 2, maxItems: 1 }), /limits/);
  for (const field of ['kind', '_key', '__proto__', 'constructor', 'prototype', '']) {
    assert.throws(
      () => defineBlock({ ...products, fields: { [field]: { type: 'string' } } }),
      /Invalid field/,
    );
  }
  assert.throws(() => defineBlock({ ...products, required: ['missing'] }), /Required fields/);
  assert.throws(() => defineBlock({ ...products, id: 'two words' }), /valid ID/);
  assert.throws(() => defineBlock({ ...products, name: ' ' }), /name/);
});
