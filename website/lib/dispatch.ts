import { blockContainer, blockKinds, type BlockKind } from '@supacms/client';

export const kinds = [...blockKinds, 'group'] as const;
export const childKinds = ['text', 'callout', 'quote'] as const;
export const options = {
  title: 'Dispatch',
  allow: blockKinds,
  minItems: 1,
  maxItems: 10,
  children: { title: 'Field log', allow: childKinds, minItems: 1, maxItems: 4 },
} as const;
export const schema = blockContainer(options);

type Leaf = { _key: string; text: string } & (
  | { kind: Exclude<BlockKind, 'image' | 'quote'> }
  | { kind: 'image'; image: 'coast' | 'summit' | 'lookout' }
  | { kind: 'quote'; attribution: string }
);
export type Row =
  | Leaf
  | { _key: string; kind: 'group'; text: string; children: Leaf[] };
export const edition: Row[] = [
  { _key: 'tide', kind: 'heading', text: 'The hour the sea stood still' },
  {
    _key: 'lead',
    kind: 'text',
    text: 'At six the tide turned. For eleven minutes, the kelp lay perfectly still and we could see straight down to the stones.',
  },
  {
    _key: 'plate',
    kind: 'image',
    image: 'coast',
    text: 'Plate 07  /  Across the inlet, looking west.',
  },
  {
    _key: 'voice',
    kind: 'quote',
    text: 'I only noticed the water moving again when the reflection of the hill broke in two.',
    attribution: 'June Bell, field recorder',
  },
  {
    _key: 'log',
    kind: 'group',
    text: 'From the shore log',
    children: [
      {
        _key: 'dawn',
        kind: 'text',
        text: '05:42 · Two black oystercatchers on the outer rocks.',
      },
      {
        _key: 'slack',
        kind: 'text',
        text: '06:11 · A ribbon of foam slips past the pier.',
      },
      {
        _key: 'margin',
        kind: 'callout',
        text: 'Margin note — Check the time against the second roll of film.',
      },
    ],
  },
];
export function template(kind: Row['kind']): Row {
  if (kind === 'callout')
    return {
      _key: 'note',
      kind,
      text: 'Field note — Listen for the gulls beyond the headland.',
    };
  return edition.find((row) => row.kind === kind)!;
}
export type Action =
  | { op: 'add'; kind: Row['kind'] }
  | { op: 'move'; key: string; by: 1 | -1 }
  | { op: 'copy' | 'remove'; key: string }
  | {
      op: 'edit';
      key: string;
      field: 'text' | 'attribution' | 'image';
      value: string;
    };

// Generate keys only for newly inserted rows. Moving an item never renumbers it.
export function change(
  rows: Row[],
  parent: string | null,
  action: Action,
  nextKey: () => string,
): Row[] {
  if (parent)
    return rows.map((row) =>
      row._key === parent && row.kind === 'group'
        ? { ...row, children: update(row.children, true) as Leaf[] }
        : row,
    );
  return update(rows, false);

  function update(list: Row[], nested: boolean): Row[] {
    const { minItems, maxItems, allow } = nested ? options.children : options;
    const index =
      action.op === 'add'
        ? list.length
        : list.findIndex((row) => row._key === action.key);
    if (index < 0) return list;
    const row = list[index];
    const result = list.slice();
    switch (action.op) {
      case 'add':
      case 'copy': {
        const source = action.op === 'add' ? template(action.kind) : row;
        if (
          list.length >= maxItems ||
          (nested && !allow.some((kind) => kind === source.kind))
        )
          return list;
        const fresh =
          source.kind === 'group'
            ? {
                ...source,
                children: source.children.map((child) => ({
                  ...child,
                  _key: nextKey(),
                })),
              }
            : source;
        result.splice(index + 1, 0, { ...fresh, _key: nextKey() });
        break;
      }
      case 'remove':
        if (list.length <= minItems) return list;
        result.splice(index, 1);
        break;
      case 'move': {
        const to = index + action.by;
        if (to < 0 || to >= list.length) return list;
        result.splice(index, 1);
        result.splice(to, 0, row);
        break;
      }
      case 'edit': {
        const { value, field } = action;
        if (field === 'text')
          result[index] = { ...row, text: value.slice(0, 600) };
        if (field === 'attribution' && row.kind === 'quote')
          result[index] = { ...row, attribution: value.slice(0, 120) };
        if (
          field === 'image' &&
          row.kind === 'image' &&
          (value === 'coast' || value === 'summit' || value === 'lookout')
        )
          result[index] = { ...row, image: value };
      }
    }
    return result;
  }
}
