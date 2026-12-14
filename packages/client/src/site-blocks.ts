import { createBlockRegistry, defineBlock, type RegisteredBlock } from './registry.js';
import type { SupaCMS } from './sdk.js';

const line = (title: string, maxLength = 90) =>
  ({ type: 'string', title, minLength: 1, maxLength }) as const;
const heading = line('Heading');
export const destinationSchema = {
  title: 'Destination',
  'x-cms-ui': { widget: 'destination' },
  oneOf: [
    { ...line('Destination', 500), format: 'uri-reference' },
    {
      type: 'object',
      'x-cms-link': true,
      additionalProperties: false,
      properties: {
        _type: { const: 'link' },
        kind: { const: 'internal' },
        entry: { type: 'string' },
        fragment: { type: 'string', maxLength: 200 },
      },
      required: ['_type', 'kind', 'entry'],
    },
  ],
} as const;
const linkFields = {
  label: line('Link text'),
  href: destinationSchema,
  target: { type: 'string', title: 'Link target', enum: ['_self', '_blank'], default: '_self' },
};
const link = defineBlock({
  id: 'link',
  name: 'Link',
  fields: linkFields,
  required: ['label', 'href'],
});
const links = createBlockRegistry([link]);
const submenu = defineBlock({
  id: 'submenu',
  name: 'Dropdown',
  fields: {
    label: line('Menu label'),
    links: links.container({ title: 'Links', minItems: 1, maxItems: 12 }),
  },
  required: ['label', 'links'],
});
const menu = defineBlock({
  id: 'navigation',
  name: 'Navigation menu',
  fields: {
    label: { ...line('Accessible name'), default: 'Main navigation' },
    items: createBlockRegistry([link, submenu]).container({
      title: 'Menu items',
      minItems: 1,
      maxItems: 16,
    }),
  },
  required: ['label', 'items'],
});
const slide = defineBlock({
  id: 'slide',
  name: 'Image slide',
  fields: {
    image: { type: 'string', 'x-cms-asset': true, title: 'Image' },
    alt: line('Alternative text', 240),
    caption: line('Caption', 300),
  },
  required: ['image', 'alt'],
});
const carousel = defineBlock({
  id: 'carousel',
  name: 'Image carousel',
  fields: {
    heading,
    slides: createBlockRegistry([slide]).container({ title: 'Slides', minItems: 1, maxItems: 16 }),
  },
  required: ['slides'],
});
const question = defineBlock({
  id: 'question',
  name: 'Question',
  fields: { question: line('Question', 180), answer: line('Answer', 3000) },
  required: ['question', 'answer'],
});
const faq = defineBlock({
  id: 'faq',
  name: 'FAQ accordion',
  fields: {
    heading,
    questions: createBlockRegistry([question]).container({
      title: 'Questions',
      minItems: 1,
      maxItems: 30,
    }),
  },
  required: ['questions'],
});
const cta = defineBlock({
  id: 'cta',
  name: 'Call to action',
  fields: { heading, body: line('Description', 500), ...linkFields },
  required: ['heading', 'label', 'href'],
});
const types = ['text', 'email', 'textarea', 'checkbox', 'tel'] as const;
const input = defineBlock({
  id: 'input',
  name: 'Form field',
  fields: {
    label: line('Field label'),
    type: { type: 'string', title: 'Input type', enum: types, default: 'text' },
    required: { type: 'boolean', title: 'Required', default: false },
    autocomplete: {
      type: 'string',
      title: 'Autocomplete',
      enum: [
        'on',
        'off',
        'name',
        'given-name',
        'family-name',
        'email',
        'tel',
        'organization',
        'postal-code',
        'country-name',
      ],
    },
    hint: line('Help text', 160),
  },
  required: ['label', 'type'],
});
const form = defineBlock({
  id: 'form',
  name: 'Form',
  fields: {
    heading,
    fields: createBlockRegistry([input]).container({ title: 'Fields', minItems: 1, maxItems: 20 }),
    submitLabel: { ...line('Button label'), default: 'Send' },
    success: { ...line('Confirmation', 240), default: 'Thanks for getting in touch.' },
  },
  required: ['heading', 'fields', 'submitLabel', 'success'],
});

export const siteBlocks = [menu, carousel, form, faq, cta] as const;
export const siteBlockRegistry = createBlockRegistry(siteBlocks);
export const headerMenuSchema = siteBlockRegistry.container({
  title: 'Header menu',
  allow: ['navigation'],
  maxItems: 1,
});

/** Resolve URI references against an inert base while preserving relative paths. */
export function siteHref(value: unknown) {
  if (typeof value !== 'string' || !value || /[\s\\\u0000-\u001f\u007f]/.test(value)) return;
  if (value.startsWith('//')) return;
  try {
    const url = new URL(value, 'https://site.invalid/');
    if (
      ['http:', 'https:', 'mailto:', 'tel:'].includes(url.protocol) &&
      !url.username &&
      !url.password &&
      url.pathname
    )
      return value;
  } catch {
    /* Leave invalid links inert in drafts. */
  }
}

export const submissionModel = {
  id: 'form-submissions',
  title: 'Form submissions',
  delivery: 'private',
  ui: { title_field: 'title' },
  schema: {
    type: 'object',
    additionalProperties: false,
    required: ['title', 'page', 'revision', 'field', 'block', 'answers'],
    properties: {
      title: line('Form'),
      page: line('Page'),
      revision: { type: 'integer' },
      field: { type: 'string' },
      block: { type: 'string' },
      answers: {
        type: 'array',
        'x-cms-keyed': true,
        maxItems: 20,
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['_key', 'label', 'value'],
          properties: {
            _key: { type: 'string' },
            label: line('Label'),
            value: { type: 'string', maxLength: 4000 },
          },
        },
      },
    },
  },
} as const;
export class FormInputError extends Error {}
/** Decode a standard form POST without trusting labels, field types or redirect URLs. */
export function readSiteForm(values: FormData | URLSearchParams) {
  const fields = new Map<string, string>();
  values.forEach((v, k) => {
    if (
      typeof v !== 'string' ||
      fields.has(k) ||
      (!['block', 'key', 'revision'].includes(k) && !k.startsWith('answer.'))
    )
      throw new FormInputError('Unexpected or repeated field.');
    fields.set(k, v);
  });
  const block = fields.get('block'),
    key = fields.get('key'),
    revision = Number(fields.get('revision'));
  if (!block || !key || !Number.isSafeInteger(revision) || revision < 1)
    throw new FormInputError('Missing form details.');
  return {
    block,
    key,
    revision,
    answers: Object.fromEntries(
      [...fields].filter(([k]) => k.startsWith('answer.')).map(([k, v]) => [k.slice(7), v]),
    ),
  };
}

// HTML email inputs accept a single DNS label. Validate each label separately.
function email(value: string) {
  const [local, host, ...rest] = value.split('@');
  return (
    !!host &&
    !rest.length &&
    /^[a-z0-9.!#$%&'*+/=?^_\x60{|}~-]+$/i.test(local) &&
    host.split('.').every(part => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(part))
  );
}
export function formAnswers(form: RegisteredBlock, answers: unknown) {
  const fields = form.fields as RegisteredBlock[];
  if (
    form.kind !== 'form' ||
    !Array.isArray(fields) ||
    !fields.length ||
    fields.length > 20 ||
    !answers ||
    typeof answers !== 'object' ||
    Array.isArray(answers) ||
    Object.keys(answers).some(k => !fields.some(f => f._key === k))
  )
    throw new FormInputError('Unexpected form fields.');
  return fields.map(f => {
    const raw = Object.hasOwn(answers, f._key) ? (answers as Record<string, unknown>)[f._key] : '';
    if (
      f.kind !== 'input' ||
      !types.some(t => t === f.type) ||
      typeof f.label !== 'string' ||
      typeof raw !== 'string' ||
      raw.length > (f.type === 'textarea' ? 4000 : 254)
    )
      throw new FormInputError('Invalid field value.');
    const value = raw.trim();
    if (!value && f.required) throw new FormInputError('Complete ' + f.label + '.');
    if (value && f.type === 'email' && !email(value))
      throw new FormInputError('Enter a valid email address.');
    if (f.type === 'checkbox' && value && value !== 'yes')
      throw new FormInputError('Invalid checkbox value.');
    return { _key: f._key, label: f.label, value };
  });
}

/** Server only. Pin page/field to a trusted route. Use a model-scoped writer. */
export async function submitSiteForm(
  client: SupaCMS,
  target: { page: string; field: string; block: string; revision: number },
  answers: unknown,
  idempotencyKey: string,
  allowed?: Readonly<Record<string, readonly string[]>>,
) {
  const page = await client.request('get', '/v1/content/{id}', {
    path: { id: target.page },
    token: null,
  });
  if (
    allowed &&
    (!Object.hasOwn(allowed, page.model) || !allowed[page.model].includes(target.field))
  )
    throw new FormInputError('Form unavailable.');
  const rows = page.data[target.field];
  const form =
    Array.isArray(rows) && rows.find(row => row._key === target.block && row.kind === 'form');
  if (page.revision !== target.revision || !form)
    throw new FormInputError('This form has changed. Refresh the page.');
  const data = {
    page: page.id,
    field: target.field,
    revision: page.revision,
    block: form._key,
    title: form.heading,
    answers: formAnswers(form, answers),
  };
  await client.request('post', '/v1/entries', {
    body: { model: submissionModel.id, data },
    idempotencyKey,
  });
  return { message: String(form.success) };
}
