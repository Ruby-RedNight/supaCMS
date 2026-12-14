import { createBlockRegistry, defineBlock } from './registry.js';
import { siteBlocks } from './site-blocks.js';

/** Opt in to product references only when the host supplies a catalog model. */
export function compositionBlocks(productModel?: string) {
  const heading = { type: 'string', title: 'Heading', maxLength: 120 } as const;
  const feature = defineBlock({
    id: 'feature',
    name: 'Feature',
    fields: {
      eyebrow: { type: 'string', title: 'Eyebrow', maxLength: 60 },
      heading,
      body: { type: 'string', title: 'Description', maxLength: 800 },
      tone: {
        type: 'string',
        title: 'Background',
        enum: ['mist', 'forest', 'sand'],
        default: 'mist',
      },
    },
    required: ['heading'],
  });
  const testimonial = defineBlock({
    id: 'testimonial',
    name: 'Testimonial',
    fields: {
      quote: { type: 'string', title: 'Quote', maxLength: 600 },
      author: { type: 'string', title: 'Attribution', maxLength: 120 },
    },
    required: ['quote'],
  });
  const products = defineBlock({
    id: 'product-grid',
    name: 'Product grid',
    fields: {
      heading,
      products: {
        title: 'Products',
        type: 'array',
        items: { type: 'string', 'x-cms-reference': productModel ?? 'products' },
        minItems: 1,
        maxItems: 6,
        uniqueItems: true,
      },
      count: { title: 'Products per row', type: 'integer', enum: [2, 3], default: 3 },
    },
    required: ['products'],
  });
  const cards = createBlockRegistry([feature, testimonial, ...(productModel ? [products] : [])]);
  const column = (title: string) => cards.container({ title, maxItems: 4 });
  const columns = defineBlock({
    id: 'columns',
    name: 'Two columns',
    fields: {
      split: {
        title: 'Column widths',
        type: 'string',
        enum: ['Equal', 'Wider left', 'Wider right'],
        default: 'Equal',
      },
      mobile: {
        title: 'On small screens',
        type: 'string',
        enum: ['Left first', 'Right first'],
        default: 'Left first',
      },
      left: column('Left'),
      right: column('Right'),
    },
    required: ['left', 'right'],
  });
  const grid = defineBlock({
    id: 'grid',
    name: 'Card grid',
    fields: {
      heading,
      count: { title: 'Cards per row', type: 'integer', enum: [2, 3, 4], default: 3 },
      cards: cards.container({ title: 'Cards', allow: ['feature', 'testimonial'], maxItems: 12 }),
    },
    required: ['cards'],
  });
  return [
    columns,
    grid,
    feature,
    testimonial,
    ...(productModel ? [products] : []),
    ...siteBlocks,
  ] as const;
}
export function compositionContainer(productModel?: string) {
  return createBlockRegistry(compositionBlocks(productModel)).container({
    title: 'Composition',
    region: 'wide',
    maxItems: 12,
  });
}
