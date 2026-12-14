import assert from 'node:assert/strict';
import { test } from 'node:test';
import ts from 'typescript';
import { createBlockRegistry, defineBlock } from '../packages/client/src/registry.js';
import { modelTypes } from '../src/routes/models.js';
import { collectLinks } from '../src/structure.js';
import { validateData } from '../src/validation.js';

const grid = defineBlock({
  id: 'product-grid',
  name: 'Product grid',
  fields: {
    title: { type: 'string' },
    products: {
      type: 'array',
      items: { type: 'string', 'x-cms-reference': 'products' },
      minItems: 1,
      maxItems: 6,
      uniqueItems: true,
    },
    columns: { type: 'integer', enum: [2, 3, 4], default: 3 },
  },
  required: ['products'],
});
const note = defineBlock({
  id: 'note',
  name: 'Note',
  fields: { title: { type: 'integer' }, message: { type: 'string' } },
  required: ['message'],
});
const cards = createBlockRegistry([grid, note]);
const columns = defineBlock({
  id: 'columns',
  name: 'Columns',
  fields: { left: cards.container(), right: cards.container({ allow: ['note'] }) },
  required: ['left', 'right'],
});
const schema = {
  type: 'object',
  properties: { body: createBlockRegistry([columns, note]).container() },
  required: ['body'],
};

test('registered contracts enforce nested variants and track references in the active branch', () => {
  const row = { _key: 'card', kind: 'product-grid', products: ['a', 'b'], title: 'Products' };
  const content = { body: [{ _key: 'cols', kind: 'columns', left: [row], right: [] }] };
  validateData(schema, content);
  assert.deepEqual(
    collectLinks(schema, content),
    ['a', 'b'].map((target, index) => ({
      path: '/body/0/left/0/products/' + index,
      target,
      model: 'products',
      asset: false,
    })),
  );
  for (const invalid of [
    { ...row, title: 1 },
    { ...row, products: ['a', 'a'] },
    { ...row, message: 'extra' },
    { ...row, kind: 'note', message: 'Invalid' },
    { _key: 'empty', kind: 'product-grid' },
  ]) {
    assert.throws(
      () => validateData(schema, { body: [{ ...content.body[0], left: [invalid] }] }),
      /does not match/,
    );
  }
  assert.throws(
    () => validateData(schema, { body: [{ ...content.body[0], right: [row] }] }),
    /does not match/,
  );
});

test('generated model types narrow by kind and keep defaulted controls optional', async () => {
  const before = structuredClone(schema);
  const source = await modelTypes([{ model_id: 'page', schema }]);
  assert.deepEqual(schema, before);
  const usage = `
    type Block = components['schemas']['page']['body'][number];
    function render(row: Block) {
      if (row.kind !== 'columns') return row.message.toUpperCase();
      const note: 'note' = row.right[0].kind;
      const child = row.left[0];
      if(child.kind === 'product-grid'){
        const ids: string[] = child.products;
        const title: string | undefined = child.title;
        const columns: 2 | 3 | 4 | undefined = child.columns;
        // @ts-expect-error Grid variants have no message property.
        void child.message;
        return ids.join();
      }
      const title: number | undefined = child.title;
      return child.message;
    }
    const page: Block = {_key:'cols',kind:'columns',left:[{_key:'card',kind:'product-grid',products:['a']}],right:[]};
    // @ts-expect-error Grid rows require products.
    const invalid: Block = {_key:'cols',kind:'columns',left:[{_key:'card',kind:'product-grid'}],right:[]};
  `;
  const options = { strict: true, noEmit: true, types: [], skipLibCheck: true };
  const host = ts.createCompilerHost(options);
  const read = host.readFile;
  host.readFile = path => (path === 'generated.ts' ? source + usage : read(path));
  const program = ts.createProgram(['generated.ts'], options, host);
  const errors = ts
    .getPreEmitDiagnostics(program)
    .map(d => ts.flattenDiagnosticMessageText(d.messageText, '\n'));
  assert.deepEqual(errors, []);
});

test('custom schemas using the widget name retain additional constraints in generated types', async () => {
  const modified = structuredClone(schema);
  Object.assign(modified.properties.body.items.properties, { audit: { type: 'string' } });
  const source = await modelTypes([{ model_id: 'page', schema: modified }]);
  assert.match(source, /audit\?: string/);
});
