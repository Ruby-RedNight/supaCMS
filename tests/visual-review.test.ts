import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planReview } from '../packages/client/src/visual-review.js';

test('review edits use stable keys across reorder, insertion, deletion and nested field updates', () => {
  const a = { _key: 'a', left: [{ _key: 'b/c~', title: 'Before' }] },
    b = { _key: 'b' },
    c = { _key: 'c' },
    d = { _key: 'd' };
  const changed = { _key: 'a', left: [{ _key: 'b/c~', title: 'After' }] };
  const op = { entry: 'x', before: { rows: [a, b, c] }, data: { rows: [c, d, changed] } };
  const plan = planReview([op]);
  assert.deepEqual(plan.selected, [op]);
  assert.deepEqual(
    plan.edits.map(e => [e.kind, e.path]),
    [
      ['reorder', '/rows'],
      ['replace', '/rows/@a/left/@b~1c~0/title'],
      ['remove', '/rows/@b'],
      ['add', '/rows/@d'],
    ],
  );
  assert.deepEqual(planReview([op], [false, true, false, true]).selected[0].data.rows, [
    changed,
    b,
    c,
    d,
  ]);
  assert.deepEqual(planReview([op], [true, false, true, false]).selected[0].data.rows, [c, a]);
  assert.deepEqual(planReview([op], [false, false, false, false]).selected, []);
});

test('type swaps and unkeyed lists stay intact, and literal keys survive', () => {
  const op = {
    entry: 'x',
    before: { cards: [{ _key: 'a', kind: 'heading', title: 'Title' }], ids: ['one', 'two'] },
    data: {
      cards: [{ _key: 'a', kind: 'quote', quote: 'Text' }],
      ids: ['two', 'one'],
      ['__proto__']: 'literal',
    },
  };
  assert.deepEqual(
    planReview([op]).edits.map(e => e.path),
    ['/__proto__', '/cards/@a', '/ids'],
  );
  assert.deepEqual(planReview([op], [true, false, true]).selected[0].data, {
    ...op.data,
    cards: op.before.cards,
  });
});

test('an optional list keeps only approved blocks and stays absent when declined', () => {
  const a = { _key: 'a' },
    b = { _key: 'b' };
  const op = { entry: 'x', before: { title: 'Old' }, data: { rows: [a, b], title: 'New' } };
  assert.deepEqual(planReview([op], [false, true, false]).selected[0].data, {
    rows: [b],
    title: 'Old',
  });
  assert.deepEqual(planReview([op], [false, false, true]).selected[0].data, { title: 'New' });
});
