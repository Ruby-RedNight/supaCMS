export const kinds = ['hero', 'text', 'quote', 'callout', 'image'] as const;
export const tones = ['paper', 'pine', 'sand'] as const;
export type Section = {
  _key: string;
  kind: (typeof kinds)[number];
  heading?: string;
  body?: string;
  image?: string;
  alt?: string;
  tone?: (typeof tones)[number];
  linkLabel?: string;
  href?: string;
};

export type LinkedSection = { _key: string; kind: 'shared'; reference: string };
export type PageRow = Section | LinkedSection;
const sectionSchema = {
  type: 'object',
  required: ['_key', 'kind'],
  additionalProperties: false,
  properties: {
    _key: { type: 'string' },
    kind: { type: 'string', enum: [...kinds] },
    tone: { type: 'string', enum: [...tones] },
    heading: { type: 'string', maxLength: 160 },
    body: { type: 'string', maxLength: 6000 },
    image: { type: 'string', 'x-cms-asset': true },
    alt: { type: 'string', maxLength: 500 },
    linkLabel: { type: 'string', maxLength: 80 },
    href: { type: 'string', maxLength: 2048, format: 'uri' },
  },
};
export const sharedSectionsModel = {
  id: 'shared_sections',
  title: 'Shared sections',
  ui: { title_field: 'title', field_order: ['title', 'section'] },
  schema: {
    type: 'object',
    additionalProperties: false,
    required: ['title', 'section'],
    properties: {
      title: { type: 'string', minLength: 1, maxLength: 160 },
      section: { ...sectionSchema, 'x-cms-ui': { widget: 'shared-section' } },
    },
  },
};
export function isSharedField(schema: {
  type?: string;
  'x-cms-keyed'?: boolean;
  'x-cms-ui'?: { widget?: string };
}) {
  return schema.type === 'object' && schema['x-cms-ui']?.widget === 'shared-section';
}
// Linked rows contain only a local identity and a real CMS reference.
// The canonical section schema deliberately excludes links to other sections.
export const layoutSchema = {
  title: 'Page builder',
  type: 'array',
  'x-cms-keyed': true,
  'x-cms-ui': { widget: 'page-builder' },
  maxItems: 50,
  items: {
    ...sectionSchema,
    properties: {
      ...sectionSchema.properties,
      kind: { type: 'string', enum: [...kinds, 'shared'] },
      reference: { type: 'string', 'x-cms-reference': sharedSectionsModel.id },
    },
    if: { properties: { kind: { const: 'shared' } } },
    then: {
      maxProperties: 3,
      properties: { reference: { type: 'string' } },
      required: ['reference'],
    },
    else: { properties: { reference: false } },
  },
};
export function isLayout(schema: {
  type?: string;
  'x-cms-keyed'?: boolean;
  'x-cms-ui'?: { widget?: string };
}) {
  return schema['x-cms-keyed'] && schema['x-cms-ui']?.widget === 'page-builder';
}
export function safeHref(value?: string) {
  if (!value || /[\s\u0000-\u001f\u007f]/.test(value)) return;
  try {
    const url = new URL(value);
    if (['https:', 'http:'].includes(url.protocol) && !url.username && !url.password)
      return url.href;
  } catch {
    return;
  }
}
export function badLink(row: Section) {
  return !!row.linkLabel !== !!row.href || (!!row.href && !safeHref(row.href));
}
