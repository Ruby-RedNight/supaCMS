import { ApiError } from './errors.js';
import { validateLink, linkSchema } from './links.js';
import { object, id } from './validation.js';

const DECORATORS = ['strong', 'em', 'code', 'underline', 'strike-through'] as const;

export const portableTextSchema = {
  type: 'array',
  'x-cms-richtext': true,
  maxItems: 500,
  items: {
    type: 'object',
    properties: {
      _type: { const: 'block' },
      _key: { type: 'string' },
      style: { enum: ['normal', 'h1', 'h2', 'h3', 'blockquote'] },
      listItem: { enum: ['bullet', 'number'] },
      level: { type: 'integer', minimum: 1, maximum: 6 },
      children: {
        type: 'array',
        maxItems: 1000,
        items: {
          type: 'object',
          properties: {
            _type: { const: 'span' },
            _key: { type: 'string' },
            text: { type: 'string' },
            marks: { type: 'array', items: { type: 'string' } },
          },
          required: ['_type', '_key', 'text', 'marks'],
          additionalProperties: false,
        },
      },
      markDefs: { type: 'array', items: linkSchema },
    },
    required: ['_type', '_key', 'style', 'children', 'markDefs'],
    additionalProperties: false,
  },
};

export function validatePortableText(input: unknown) {
  if (!Array.isArray(input) || input.length > 500) {
    throw new ApiError(
      422,
      'invalid_richtext',
      'Portable Text must be an array of at most 500 blocks',
    );
  }

  const blocks = new Set<string>();
  const links: { path: string; entry: string; fragment?: string }[] = [];

  for (const [index, raw] of input.entries()) {
    const block = object(raw);
    id(block._key);
    if (blocks.has(block._key)) {
      throw new ApiError(422, 'duplicate_block_key', 'Block keys must be unique');
    }
    blocks.add(block._key);

    if (
      block._type !== 'block' ||
      !Array.isArray(block.children) ||
      !Array.isArray(block.markDefs)
    ) {
      throw new ApiError(
        422,
        'invalid_richtext',
        'Expected Portable Text blocks, spans and markDefs',
      );
    }

    const defs = new Set<string>();
    for (const [j, rawLink] of block.markDefs.entries()) {
      const link = object(rawLink);
      id(link._key);
      if (defs.has(link._key) || (DECORATORS as readonly string[]).includes(link._key)) {
        throw new ApiError(
          422,
          'duplicate_mark_key',
          'Annotation keys must be unique and distinct from decorators',
        );
      }
      defs.add(link._key);

      const valid = validateLink(link);
      if (valid.kind === 'internal') {
        links.push({
          path: `/${index}/markDefs/${j}`,
          entry: valid.entry,
          fragment: valid.fragment,
        });
      }
    }

    const spans = new Set<string>();
    for (const rawSpan of block.children) {
      const span = object(rawSpan);
      id(span._key);
      if (spans.has(span._key)) {
        throw new ApiError(422, 'duplicate_span_key', 'Span keys must be unique within a block');
      }
      spans.add(span._key);

      if (
        span._type !== 'span' ||
        typeof span.text !== 'string' ||
        !Array.isArray(span.marks) ||
        span.marks.some(
          (m: unknown) =>
            typeof m !== 'string' ||
            (!defs.has(m) && !(DECORATORS as readonly string[]).includes(m)),
        )
      ) {
        throw new ApiError(
          422,
          'invalid_marks',
          'Each mark must be a supported decorator or an existing annotation',
        );
      }
    }
  }

  return links;
}
