import * as Y from 'yjs';
import { fieldSource } from '@supacms/client/preview';
import { type Schema, type Data, text } from './types';
import { isSharedField } from './layout';
import { seedRich, readRich, replaceRich } from './rich-binding';
import type { Edits } from './autosave';

type Fields = Record<string, Schema>;
const richId = (key: string) => 'field-' + fieldSource('', key).field;
const plain = (s: Schema) =>
  s.type === 'string' && !s.enum && !s['x-cms-reference'] && !s['x-cms-asset'];
function splice(old: string, next: string) {
  let a = 0,
    b = 0;
  while (a < old.length && a < next.length && old[a] === next[a]) a++;
  while (
    b < old.length - a &&
    b < next.length - a &&
    old[old.length - 1 - b] === next[next.length - 1 - b]
  )
    b++;
  // A Y.Text operation cannot split a surrogate pair.
  if (a && /[\uD800-\uDBFF]/.test(old[a - 1])) a--;
  if (b && /[\uDC00-\uDFFF]/.test(old[old.length - b])) b--;
  return { start: a, remove: old.length - a - b, insert: next.slice(a, next.length - b) };
}
function setText(field: Y.Text, next: string) {
  const { start, remove, insert } = splice(field.toString(), next);
  if (remove) field.delete(start, remove);
  if (insert) field.insert(start, insert);
}

// Store the order separately from the rows so moving a section cannot overwrite
// another editor's changes to that section. Each text property is its own CRDT.
function updateRows(doc: Y.Doc, key: string, schema: Schema, rows: Data[]) {
  const order = doc.getArray<string>('order:' + key);
  const ids = rows.map(row => String(row._key));
  const before = order.toArray();
  if (JSON.stringify(ids) !== JSON.stringify(before)) {
    let start = 0,
      end = 0;
    while (start < ids.length && ids[start] === before[start]) start++;
    while (
      end < Math.min(ids.length, before.length) - start &&
      ids.at(-1 - end) === before.at(-1 - end)
    )
      end++;
    order.delete(start, before.length - start - end);
    order.insert(start, ids.slice(start, ids.length - end));
  }
  for (const row of rows)
    updateProperties(doc.getMap('row:' + JSON.stringify([key, row._key])), row, schema.items!);
}
function updateProperties(props: Y.Map<unknown>, row: Data, schema: Schema) {
  for (const name of props.keys()) if (!Object.hasOwn(row, name)) props.delete(name);
  for (const [name, value] of Object.entries(row)) {
    const prev = props.get(name);
    if (name !== '_key' && typeof value === 'string' && plain(schema.properties?.[name] ?? {})) {
      if (prev instanceof Y.Text) setText(prev, value);
      else props.set(name, new Y.Text(value));
    } else if (JSON.stringify(value) !== JSON.stringify(prev)) props.set(name, value);
  }
}
export function putField(doc: Y.Doc, key: string, s: Schema, value: string) {
  doc.transact(() => {
    if (s['x-cms-richtext']) {
      const id = richId(key);
      if (doc.share.has(id)) replaceRich(doc, id, value);
      else seedRich(doc, id, value);
    } else if (isSharedField(s))
      updateProperties(doc.getMap('section:' + key), JSON.parse(value || '{}'), s);
    else if (plain(s)) setText(doc.getText('text:' + key), value);
    else if (s['x-cms-keyed'] && s.items?.properties) {
      if (value || doc.getArray('order:' + key).length) doc.getMap('present').set(key, !!value);
      updateRows(doc, key, s, JSON.parse(value || '[]'));
    } else doc.getMap('values').set(key, value);
  });
}
function readField(doc: Y.Doc, key: string, s: Schema) {
  if (s['x-cms-richtext']) return readRich(doc, richId(key));
  if (isSharedField(s)) {
    const section = doc.getMap('section:' + key);
    return section.size ? text(section.toJSON()) : '';
  }
  if (plain(s)) return doc.getText('text:' + key).toString();
  if (s['x-cms-keyed'] && s.items?.properties) {
    if (!doc.getMap('present').get(key)) return '';
    const ids = new Set(doc.getArray<string>('order:' + key).toArray());
    return text([...ids].map(id => doc.getMap('row:' + JSON.stringify([key, id])).toJSON()));
  }
  return doc.getMap<string>('values').get(key) ?? '';
}
export function seedDocument(fields: Fields, data: Data) {
  const doc = new Y.Doc();
  doc.transact(() => {
    for (const [k, s] of Object.entries(fields)) {
      putField(doc, k, s, text(data[k]));
      if (s['x-cms-richtext']) doc.getMap('initial').set(k, [readField(doc, k, s), text(data[k])]);
    }
  });
  return doc;
}
const canonical = (value: unknown) =>
  JSON.stringify(value, (_, o) =>
    o && typeof o === 'object' && !Array.isArray(o)
      ? Object.fromEntries(
          Object.keys(o)
            .sort()
            .map(k => [k, o[k]]),
        )
      : o,
  );
export function changes(doc: Y.Doc, fields: Fields, base: Data) {
  const result: Edits = {};
  for (const [k, s] of Object.entries(fields)) {
    let next = readField(doc, k, s);
    if (s['x-cms-richtext']) {
      const initial = doc.getMap<[string, string]>('initial').get(k);
      if (initial && initial[0] === next) next = initial[1];
    }
    if (next === text(base[k])) continue;
    if ((s.type === 'object' || s.type === 'array' || s['x-cms-richtext']) && next) {
      try {
        if (canonical(JSON.parse(next)) === canonical(base[k])) continue;
      } catch {
        /* incomplete JSON stays editable */
      }
    }
    result[k] = next;
  }
  return result;
}

// React replaces a controlled input's selection when a remote value arrives.
export function preserveCaret(key: string, next: string) {
  const el = document.activeElement;
  if (
    !(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) ||
    el.selectionStart === null ||
    el.selectionEnd === null
  )
    return;
  if (
    el.id !== richId(key) &&
    el.getAttribute('aria-label') !== 'Inline ' + key.charAt(0).toUpperCase() + key.slice(1)
  )
    return;
  const delta = splice(el.value, next);
  const map = (pos: number) =>
    pos < delta.start ? pos : Math.max(delta.start, pos - delta.remove) + delta.insert.length;
  const start = map(el.selectionStart),
    end = map(el.selectionEnd);
  requestAnimationFrame(() => {
    if (document.activeElement === el && el.value === next) el.setSelectionRange(start, end);
  });
}
