export const blockKinds = ['text', 'heading', 'quote', 'callout', 'image'] as const;
export type BlockKind = (typeof blockKinds)[number];
export type BlockContainerOptions = {
  title?: string;
  /** Template-defined placement hint. The field name is the storage key. */
  region?: string;
  allow?: readonly BlockKind[];
  minItems?: number;
  maxItems?: number;
  /** Enables a group with its own independently restricted list. */
  children?: BlockContainerOptions;
};

export function containerLimits(minItems: number, maxItems?: number) {
  if (
    !Number.isSafeInteger(minItems) ||
    minItems < 0 ||
    (maxItems !== undefined &&
      (!Number.isSafeInteger(maxItems) || maxItems < 1 || maxItems < minItems))
  )
    throw new Error('Invalid block count limits.');
  return { minItems, ...(maxItems !== undefined && { maxItems }) };
}

/** A portable JSON Schema fragment for a model property or nested list. */
export function blockContainer(options: BlockContainerOptions = {}) {
  const { title, region, allow = blockKinds, minItems = 0, maxItems, children } = options;
  if (
    (!allow.length && !children) ||
    new Set(allow).size !== allow.length ||
    allow.some(k => !blockKinds.includes(k))
  )
    throw new Error('Choose distinct supported block types.');
  const kinds: string[] = [...allow];
  const properties: Record<string, Record<string, unknown>> = {
    _key: { type: 'string' },
    kind: { type: 'string', enum: kinds },
    text: { type: 'string' },
  };
  const rules: Record<string, unknown>[] = [];
  function restrict(kind: string, key: string, required: boolean) {
    rules.push({
      if: { required: ['kind'], properties: { kind: { const: kind } } },
      then: { properties: { [key]: true }, ...(required && { required: [key] }) },
      else: { properties: { [key]: false } },
    });
  }
  if (allow.includes('quote')) {
    properties.attribution = { type: 'string' };
    restrict('quote', 'attribution', false);
  }
  if (allow.includes('image')) {
    properties.image = { type: 'string', 'x-cms-asset': true };
    restrict('image', 'image', true);
  }
  if (children) {
    kinds.push('group');
    properties.children = blockContainer(children);
    restrict('group', 'children', true);
  }
  return {
    type: 'array',
    'x-cms-keyed': true,
    'x-cms-ui': { widget: 'block-container', ...(region && { region }) },
    ...(title && { title }),
    ...containerLimits(minItems, maxItems),
    description:
      'Ordered blocks. Use a unique _key, an allowed kind and text. For images text is the caption. For groups it is the heading.',
    items: {
      type: 'object',
      additionalProperties: false,
      'x-cms-ui': { widget: 'content-block' },
      properties,
      required: ['_key', 'text', ...(allow.includes('text') ? [] : ['kind'])],
      ...(rules.length && { allOf: rules }),
    },
  };
}
