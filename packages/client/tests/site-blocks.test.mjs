import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  siteBlockRegistry,
  siteHref,
  headerMenuSchema,
  formAnswers,
  FormInputError,
  readSiteForm,
  submissionModel,
  registeredBlockFields,
} from '../dist/sdk.js';

test('built-in containers expose scoped variant contracts without requiring a starter project', () => {
  const blocks = siteBlockRegistry.container();
  assert.deepEqual(blocks.items.properties.kind.enum, [
    'navigation',
    'carousel',
    'form',
    'faq',
    'cta',
  ]);
  const menu = registeredBlockFields(headerMenuSchema.items, 'navigation');
  assert.deepEqual(menu.fields.items.items.properties.kind.enum, ['link', 'submenu']);
  assert.equal(headerMenuSchema.maxItems, 1);
  assert.deepEqual(
    registeredBlockFields(menu.fields.items.items, 'submenu').fields.links.items.properties.kind
      .enum,
    ['link'],
  );
  assert.equal(
    registeredBlockFields(menu.fields.items.items, 'link').fields.href.oneOf[0].format,
    'uri-reference',
  );
  const slide = registeredBlockFields(
    registeredBlockFields(blocks.items, 'carousel').fields.slides.items,
    'slide',
  );
  assert.ok(slide.fields.image['x-cms-asset']);
  assert.ok(slide.required.includes('alt'));
  assert.throws(() => siteBlockRegistry.container({ allow: ['slide'] }));
  assert.equal(submissionModel.delivery, 'private');
});
test('safe HTML link destinations include fragment, relative, email and phone references', () => {
  for (const value of [
    '#contact',
    '/home',
    '../news',
    '?page=2',
    'mailto:help@example.org',
    'tel:+15550100',
    'https://example.org',
  ])
    assert.equal(siteHref(value), value);
  for (const value of [
    'javascript:alert(1)',
    'data:text/html,foo',
    '//example.com',
    'https://me:pw@example.com',
    '/\\example.com',
    'java\nscript:bad',
    '',
  ])
    assert.equal(siteHref(value), undefined);
});
test('standard form posts use stable field keys and trusted labels', () => {
  const values = new URLSearchParams(
    'key=once&block=contact&revision=3&answer.email=a%40example.com&answer.consent=yes',
  );
  const decoded = readSiteForm(values);
  assert.equal(decoded.revision, 3);
  const form = {
    kind: 'form',
    fields: [
      { _key: 'email', kind: 'input', type: 'email', label: 'Your email', required: true },
      { _key: 'consent', kind: 'input', type: 'checkbox', label: 'Agree', required: true },
    ],
  };
  assert.deepEqual(formAnswers(form, decoded.answers), [
    { _key: 'email', label: 'Your email', value: 'a@example.com' },
    { _key: 'consent', label: 'Agree', value: 'yes' },
  ]);
  for (const input of [
    { email: 'a@example.com' },
    { email: 'bad@-domain', consent: 'yes' },
    { ...decoded.answers, other: 'x' },
    { ...decoded.answers, consent: 'no' },
    { ...decoded.answers, email: ['a@example.com'] },
  ])
    assert.throws(() => formAnswers(form, input), FormInputError);
  values.append('answer.email', 'other@example.com');
  assert.throws(() => readSiteForm(values), FormInputError);
});

test('choice fields accept only published options and keep stable keys', () => {
  for (const type of ['select', 'radio']) {
    const field = {
      kind: 'input',
      _key: 'place',
      type,
      label: 'Place',
      choices: ' Coast \r\nSummit\n',
    };
    const form = { kind: 'form', fields: [field] };
    assert.equal(formAnswers(form, { place: 'Coast' })[0].value, 'Coast');
    assert.equal(formAnswers(form, {})[0].value, '');
    assert.throws(() => formAnswers(form, { place: 'Other' }), FormInputError);
    field.required = true;
    assert.throws(() => formAnswers(form, {}), FormInputError);
    for (const choices of [
      '',
      'Coast\nCoast',
      'a'.repeat(101),
      Array.from({ length: 41 }, (_, i) => i).join('\n'),
    ]) {
      field.choices = choices;
      assert.throws(() => formAnswers(form, { place: 'Coast' }), FormInputError);
    }
  }
});
test('date and number answers reject invalid calendar days and non-finite values', () => {
  for (const [type, valid, invalid] of [
    ['date', '2024-02-29', ['2025-02-29', '2024-04-31', '0000-01-01', 'yesterday']],
    ['number', '-0.25', ['1e309', 'Infinity', '0x21', '3.2.1', '1,000']],
  ]) {
    const form = { kind: 'form', fields: [{ kind: 'input', _key: 'item', type, label: 'Value' }] };
    assert.equal(formAnswers(form, { item: valid })[0].value, valid);
    assert.equal(formAnswers(form, {})[0].value, '');
    for (const item of invalid) assert.throws(() => formAnswers(form, { item }), FormInputError);
  }
});
