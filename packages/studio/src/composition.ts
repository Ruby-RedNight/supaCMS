import { createBlockRegistry } from '@supacms/client';
import { compositionBlocks, compositionContainer } from '@supacms/client/blocks';
import type { ReactNode } from 'react';
import type { Data } from './types.js';
export type CompositionRenderer = {
  library: (row: Data) => ReactNode;
  feature: (row: Data) => ReactNode;
  testimonial: (row: Data) => ReactNode;
  products: (row: Data) => ReactNode;
  columns: (row: Data) => ReactNode;
  grid: (row: Data) => ReactNode;
};
export const compositionRegistry = createBlockRegistry(
  compositionBlocks('products').map(def => ({
    ...def,
    render: (row: Data, view: CompositionRenderer) => {
      switch (def.id) {
        case 'feature':
        case 'testimonial':
        case 'columns':
        case 'grid':
          return view[def.id](row);
        case 'product-grid':
          return view.products(row);
        default:
          return view.library(row);
      }
    },
  })),
);
export const compositionSchema = compositionContainer('products');
export const exampleComposition = [
  {
    _key: 'trail-pair',
    kind: 'columns',
    split: 'Wider left',
    mobile: 'Left first',
    left: [
      {
        _key: 'packing',
        kind: 'feature',
        eyebrow: 'Field guide',
        heading: 'Pack for the ridge',
        body: 'Carry a light shell. The wind picks up as the trail leaves the trees.',
        tone: 'forest',
      },
    ],
    right: [
      {
        _key: 'guide',
        kind: 'testimonial',
        quote: 'Leave a little room in your day for the view.',
        author: 'Maya Chen',
      },
    ],
  },
  {
    _key: 'gear',
    kind: 'product-grid',
    heading: 'In the daypack',
    products: ['summit-pack', 'ridge-flask', 'coast-shell'],
    count: 3,
  },
];
