import { Schema, type Node as DocNode, type MarkSpec } from 'prosemirror-model';
import { Plugin, type Transaction } from 'prosemirror-state';

export type Annotation = { _key: string; _type: 'link' } & (
  { kind: 'external'; href: string } | { kind: 'internal'; entry: string; fragment?: string }
);
type Span = { _key: string; _type: 'span'; text: string; marks: string[] };
export type Paragraph = {
  _key: string;
  _type: 'block';
  style: string;
  listItem?: string;
  level?: number;
  markDefs: Annotation[];
  children: Span[];
};

export const styles: Record<string, string> = {
  normal: 'Paragraph',
  h1: 'Heading 1',
  h2: 'Heading 2',
  h3: 'Heading 3',
  blockquote: 'Quote',
  bullet: 'Bullet list',
  number: 'Numbered list',
};
export function blockAttrs(type: string) {
  const list = type === 'bullet' || type === 'number';
  return { style: list ? 'normal' : type, listItem: list ? type : null, level: list ? 1 : null };
}
export function validLink(value: string) {
  try {
    const url = new URL(value);
    return (
      value.length <= 2048 &&
      !/[\s\u0000-\u001f\u007f]/.test(value) &&
      ['https:', 'http:', 'mailto:', 'tel:'].includes(url.protocol) &&
      !url.username &&
      !url.password &&
      !!url.pathname
    );
  } catch {
    return false;
  }
}
const decorator = (tag: string, ...others: string[]): MarkSpec => ({
  parseDOM: [tag, ...others].map(tag => ({ tag })),
  toDOM: () => [tag, 0],
});
export const schema = new Schema({
  nodes: {
    doc: { content: 'paragraph+' },
    paragraph: {
      group: 'block',
      content: 'text*',
      attrs: {
        key: { default: null },
        style: { default: 'normal' },
        listItem: { default: null },
        level: { default: null },
      },
      parseDOM: [
        {
          tag: 'li',
          getAttrs: el => blockAttrs(el.parentElement?.tagName === 'OL' ? 'number' : 'bullet'),
        },
        { tag: 'blockquote', getAttrs: () => blockAttrs('blockquote') },
        ...['h1', 'h2', 'h3'].map(tag => ({ tag, getAttrs: () => blockAttrs(tag) })),
        { tag: 'p' },
      ],
      toDOM: node => [
        'p',
        {
          'data-style': node.attrs.style,
          'data-list': node.attrs.listItem,
          'data-level': node.attrs.level,
        },
        0,
      ],
    },
    text: { group: 'inline' },
  },
  marks: {
    strong: decorator('strong', 'b'),
    em: decorator('em', 'i'),
    underline: decorator('u'),
    'strike-through': decorator('s', 'strike', 'del'),
    code: decorator('code'),
    annotation: {
      attrs: { link: {} },
      inclusive: false,
      excludes: '',
      parseDOM: [
        {
          tag: 'a[href]',
          getAttrs: el => {
            const href = el.getAttribute('href')!;
            return validLink(href)
              ? { link: { _key: crypto.randomUUID(), _type: 'link', kind: 'external', href } }
              : false;
          },
        },
      ],
      toDOM: m => [
        'span',
        { class: 'richLink', title: m.attrs.link.href ?? m.attrs.link.entry },
        0,
      ],
    },
    identity: { attrs: { key: {} }, toDOM: () => ['span', 0] },
  },
});
// Reuse unchanged blocks verbatim, including empty spans and annotation order.
const originals = new WeakMap<DocNode, Paragraph>();
export function readPortable(raw: string, emptyKey?: string) {
  const blocks: Paragraph[] = JSON.parse(raw || '[]') ?? [];
  return schema.node(
    'doc',
    null,
    blocks.length
      ? blocks.map(b => {
          const links = new Map(b.markDefs.map(l => [l._key, l]));
          const block = schema.node(
            'paragraph',
            { key: b._key, style: b.style, listItem: b.listItem, level: b.level },
            b.children
              .filter(s => s.text)
              .map(s =>
                schema.text(s.text, [
                  schema.mark('identity', { key: s._key }),
                  ...s.marks.map(k =>
                    links.has(k)
                      ? schema.mark('annotation', { link: links.get(k) })
                      : schema.mark(k),
                  ),
                ]),
              ),
          );
          originals.set(block, b);
          return block;
        })
      : [schema.node('paragraph', { key: emptyKey ?? crypto.randomUUID() })],
  );
}
// Enter and paste can duplicate a source key. Assign each new node its own
// identity in the same transaction so subsequent typing keeps that key.
export function stableKeys(remote?: (tr: Transaction) => boolean) {
  return new Plugin({
    appendTransaction(trs, _old, state) {
      // The originating editor assigns IDs. Never generate new operations while
      // applying a remote update or restoring a collaborative undo step.
      if (!trs.some(t => t.docChanged && !remote?.(t))) return;
      const tr = state.tr,
        seen = new Set<string>();
      state.doc.forEach((block, pos) => {
        const key = block.attrs.key;
        if (!key || seen.has(key))
          tr.setNodeMarkup(pos, undefined, { ...block.attrs, key: crypto.randomUUID() });
        seen.add(key);
        const spans = new Set<string>();
        block.forEach((child, offset) => {
          const mark = schema.marks.identity.isInSet(child.marks);
          const key = mark?.attrs.key;
          if (!key || spans.has(key)) {
            const start = pos + 1 + offset;
            tr.addMark(
              start,
              start + child.nodeSize,
              schema.mark('identity', { key: crypto.randomUUID() }),
            );
          }
          spans.add(key);
        });
      });
      if (tr.steps.length) return tr;
    },
  });
}
// Two concurrent formatting edits can split one keyed span independently.
// Never allocate random IDs when serializing a merged, read-only Yjs snapshot.
function uniqueKey(seen: Set<string>, candidate: string | undefined) {
  let key = candidate;
  if (!key || seen.has(key)) {
    let index = seen.size;
    do {
      key = 'merged-' + index++;
    } while (seen.has(key));
  }
  seen.add(key);
  return key;
}
export function writePortable(doc: DocNode): Paragraph[] {
  const result: Paragraph[] = [];
  const blocks = new Set<string>();
  doc.forEach(node => {
    const original = originals.get(node);
    if (original && !blocks.has(original._key)) {
      blocks.add(original._key);
      result.push(original);
      return;
    }
    const { key, style, listItem, level } = node.attrs;
    const spans = new Set<string>();
    const children: Span[] = [],
      links = new Map<string, Annotation>();
    node.forEach(child => {
      const marks: string[] = [];
      for (const mark of child.marks) {
        if (mark.type === schema.marks.identity) continue;
        if (mark.type !== schema.marks.annotation) {
          marks.push(mark.type.name);
          continue;
        }
        const link: Annotation = mark.attrs.link;
        links.set(link._key, link);
        marks.push(link._key);
      }
      children.push({
        _type: 'span',
        _key: uniqueKey(spans, schema.marks.identity.isInSet(child.marks)?.attrs.key),
        text: child.text!,
        marks,
      });
    });
    result.push({
      _key: uniqueKey(blocks, key),
      _type: 'block',
      style,
      ...(listItem ? { listItem } : {}),
      ...(level ? { level } : {}),
      children,
      markDefs: [...links.values()],
    });
  });
  return result;
}
