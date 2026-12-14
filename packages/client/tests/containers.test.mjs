import test from 'node:test';
import assert from 'node:assert/strict';
import { blockContainer } from '../dist/sdk.js';

test('container schemas isolate per-level rules and protect the legacy text default', () => {
  const schema = blockContainer({
    allow: ['quote'],
    maxItems: 2,
    children: { allow: ['text'], minItems: 1 },
  });
  assert.deepEqual(schema.items.properties.kind.enum, ['quote', 'group']);
  assert.ok(schema.items.required.includes('kind'));
  assert.equal(schema.items.properties.image, undefined);
  assert.deepEqual(schema.items.properties.children.items.properties.kind.enum, ['text']);
  assert.equal(schema.items.properties.children.minItems, 1);
  assert.ok(!blockContainer().items.required.includes('kind'));
  for (const options of [
    { allow: [] },
    { allow: ['text', 'text'] },
    { allow: ['unknown'] },
    { maxItems: 0 },
    { minItems: 2, maxItems: 1 },
    { minItems: -1 },
    { children: { allow: [] } },
  ])
    assert.throws(() => blockContainer(options));
});
