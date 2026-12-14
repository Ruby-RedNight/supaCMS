import type { Schema } from './types.js';

export const regions = ['lead', 'body', 'end', 'wide'] as const;

export function isContainer(schema: Schema) {
  return (
    !!schema['x-cms-keyed'] &&
    ['content-block', 'registered-block'].includes(schema.items?.['x-cms-ui']?.widget ?? '')
  );
}
export function containers(properties: Record<string, Schema>, region: string) {
  return Object.entries(properties).filter(
    ([key, s]) =>
      (isContainer(s) || (key === 'blocks' && s.items && contentPreset(s.items))) &&
      (s['x-cms-ui']?.region || 'body') === region,
  );
}

// Only extend the original open-ended Studio preset. Custom and closed
// schemas must explicitly declare the discriminator and supported choices.
export function contentPreset(item: Schema & { 'x-cms-ui'?: { widget?: string } }) {
  if (item['x-cms-ui']?.widget === 'content-block') return item;
  const fields = item.properties;
  if (
    item.type === 'object' &&
    Object.keys(item).length === 3 &&
    item.required?.join() === '_key,text' &&
    fields &&
    Object.keys(fields).length === 2 &&
    fields._key?.type === 'string' &&
    fields.text?.type === 'string' &&
    Object.keys(fields.text).length === 1
  )
    return {
      ...item,
      properties: {
        ...fields,
        kind: { type: 'string', enum: ['text', 'heading', 'quote', 'callout'] },
      },
    };
}

export function blockFields(schema: Schema, kind: string): Schema {
  const fields = schema.properties!;
  if (kind === 'group' && fields.children)
    return {
      ...schema,
      properties: { text: { ...fields.text, title: 'Group heading' }, children: fields.children },
    };
  const title =
    kind === 'image'
      ? 'Caption'
      : kind === 'quote'
        ? 'Quotation'
        : kind === 'heading'
          ? 'Heading'
          : 'Text';
  return {
    ...schema,
    properties: {
      ...(kind === 'image' && { image: fields.image }),
      text: { ...fields.text, title },
      ...(kind === 'quote' && { attribution: { type: 'string', title: 'Attribution' } }),
    },
  };
}
