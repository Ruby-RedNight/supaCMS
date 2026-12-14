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
