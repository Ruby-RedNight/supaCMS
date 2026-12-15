import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Ajv } from 'ajv';
import {
  change,
  edition,
  kinds,
  schema,
  type Action,
  type Row,
} from '../lib/dispatch.ts';

const validate = new Ajv({ strict: false }).compile(schema);
function group(rows: Row[], key = 'log') {
  const row = rows.find((r) => r._key === key);
  assert.ok(row?.kind === 'group');
  return row;
}

function fixture() {
  let rows = structuredClone(edition);
  let issued = 0;
  function apply(action: Action, parent: string | null = null) {
    const before = structuredClone(rows);
    const result = change(rows, parent, action, () => `fresh-${++issued}`);
    assert.deepEqual(rows, before, 'edits must not mutate an earlier snapshot');
    assert.ok(validate(result), JSON.stringify(validate.errors));
    const keys = result.flatMap((row) =>
      row.kind === 'group'
        ? [row._key, ...row.children.map((child) => child._key)]
        : [row._key],
    );
    assert.equal(new Set(keys).size, keys.length);
    rows = result;
    return result;
  }
  return {
    apply,
    get rows() {
      return rows;
    },
    get issued() {
      return issued;
    },
  };
}

void test('edits preserve keys, target the requested fields and bound long input', () => {
  const f = fixture();
  const initial = structuredClone(edition);
  f.apply({
    op: 'edit',
    key: 'voice',
    field: 'attribution',
    value: 'a'.repeat(121),
  });
  f.apply({ op: 'edit', key: 'plate', field: 'image', value: 'summit' });
  f.apply(
    { op: 'edit', key: 'dawn', field: 'text', value: 'b'.repeat(601) },
    'log',
  );
  assert.deepEqual(f.rows[3], { ...initial[3], attribution: 'a'.repeat(120) });
  assert.deepEqual(f.rows[2], { ...initial[2], image: 'summit' });
  assert.deepEqual(group(f.rows).children[0], {
    ...group(initial).children[0],
    text: 'b'.repeat(600),
  });
  assert.deepEqual(edition, initial);
  assert.equal(f.issued, 0);
});

void test('reordering and removing rows leave surviving keys unchanged', () => {
  const f = fixture();
  f.apply({ op: 'move', key: 'tide', by: 1 });
  f.apply({ op: 'move', key: 'margin', by: -1 }, 'log');
  f.apply({ op: 'remove', key: 'voice' });
  assert.deepEqual(
    f.rows.map((r) => r._key),
    ['lead', 'tide', 'plate', 'log'],
  );
  assert.deepEqual(
    group(f.rows).children.map((r) => r._key),
    ['dawn', 'margin', 'slack'],
  );
  assert.equal(f.issued, 0);
});

void test('a copied group has independent children with fresh keys', () => {
  const f = fixture();
  const original = group(f.rows);
  const copy = f.apply({ op: 'copy', key: 'log' }).at(-1);
  assert.ok(copy?.kind === 'group');
  assert.equal(f.issued, 1 + original.children.length);
  assert.deepEqual(
    copy.children.map((c) => c.text),
    original.children.map((c) => c.text),
  );
  assert.notEqual(copy.children[0], original.children[0]);
  f.apply(
    {
      op: 'edit',
      key: copy.children[0]._key,
      field: 'text',
      value: 'Another shore',
    },
    copy._key,
  );
  assert.equal(group(f.rows, copy._key).children[0].text, 'Another shore');
  assert.deepEqual(group(f.rows), original);
});

void test('top-level additions support all templates and respect both size limits', () => {
  const f = fixture();
  for (const row of edition.slice(1)) f.apply({ op: 'remove', key: row._key });
  assert.equal(f.apply({ op: 'remove', key: 'tide' }).length, 1);
  for (const kind of kinds)
    assert.equal(f.apply({ op: 'add', kind }).at(-1)?.kind, kind);
  for (let i = 0; i < 3; i++) f.apply({ op: 'copy', key: 'tide' });
  assert.equal(f.rows.length, 10);
  const full = f.rows;
  const issued = f.issued;
  assert.deepEqual(f.apply({ op: 'copy', key: 'tide' }), full);
  assert.deepEqual(f.apply({ op: 'add', kind: 'group' }), full);
  assert.equal(f.issued, issued);
  assert.equal(validate([...full, ...edition]), false);
});

void test('nested lists reject unsupported kinds, overflow and removal of the last child', () => {
  const f = fixture();
  for (const kind of ['heading', 'group', 'image'] as const)
    assert.deepEqual(f.apply({ op: 'add', kind }, 'log'), edition);
  assert.equal(f.issued, 0);
  const full = f.apply({ op: 'add', kind: 'quote' }, 'log');
  assert.equal(group(full).children.length, 4);
  assert.deepEqual(f.apply({ op: 'copy', key: 'dawn' }, 'log'), full);
  assert.deepEqual(f.apply({ op: 'add', kind: 'text' }, 'log'), full);
  for (const child of group(full).children)
    f.apply({ op: 'remove', key: child._key }, 'log');
  assert.equal(group(f.rows).children.length, 1);
  assert.equal(group(f.rows).children[0].kind, 'quote');
});

void test('invalid moves, fields, image choices and missing targets are ignored', () => {
  const f = fixture();
  for (const action of [
    { op: 'move', key: 'tide', by: -1 },
    { op: 'move', key: 'log', by: 1 },
    { op: 'edit', key: 'plate', field: 'image', value: 'missing' },
    { op: 'edit', key: 'plate', field: 'attribution', value: 'unexpected' },
    { op: 'edit', key: 'lead', field: 'image', value: 'coast' },
    { op: 'remove', key: 'missing' },
    { op: 'copy', key: 'dawn' },
  ] as const)
    assert.deepEqual(f.apply(action), edition);
  for (const parent of ['missing', 'lead'])
    assert.deepEqual(f.apply({ op: 'add', kind: 'text' }, parent), edition);
  assert.equal(f.issued, 0);
});
