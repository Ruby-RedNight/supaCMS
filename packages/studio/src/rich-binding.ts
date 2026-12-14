import type { Doc, XmlFragment } from 'yjs';
import type { Awareness } from 'y-protocols/awareness';
import type { Transaction, EditorState } from 'prosemirror-state';
import {
  initProseMirrorDoc,
  updateYFragment,
  prosemirrorToYXmlFragment,
  yXmlFragmentToProseMirrorRootNode,
  ySyncPlugin,
  ySyncPluginKey,
  yUndoPluginKey,
  yCursorPlugin,
  yUndoPlugin,
  undoCommand,
  redoCommand,
} from 'y-prosemirror';
import { readPortable, writePortable, schema } from './portable';
import { text } from './types';

// Only seed a fresh room. Mounting another view must never replace a live fragment.
export function seedRich(doc: Doc, id: string, value: string) {
  const field = doc.getXmlFragment(id);
  if (!field.length) prosemirrorToYXmlFragment(readPortable(value, 'initial'), field);
}
// Explicitly replay pending local edits when joining a room. Never call
// this from a ProseMirror dispatch or when consuming a remote snapshot.
export function replaceRich(doc: Doc, id: string, value: string) {
  const field = doc.getXmlFragment(id);
  const { meta } = initProseMirrorDoc(field, schema);
  updateYFragment(doc, field, readPortable(value, 'initial'), meta);
}
export function readRich(doc: Doc, id: string) {
  const field = doc.getXmlFragment(id);
  if (!field.length) return '';
  const root = yXmlFragmentToProseMirrorRootNode(field, schema);
  return text(writePortable(root));
}

export const remoteRich = (tr: Transaction) => !!tr.getMeta(ySyncPluginKey)?.isChangeOrigin;
export { undoCommand as undoRich, redoCommand as redoRich };

function color(value: unknown) {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value : '#08675b';
}
// The inspector and canvas may show the same fragment simultaneously. A
// background binding must not clear another view's cursor on blur/unmount.
const active = new WeakMap<Awareness, symbol>();
function cursorChannel(awareness: Awareness, id: string) {
  const owner = Symbol();
  return {
    getLocalState: () => (active.get(awareness) === owner ? awareness.getLocalState() : null),
    getStates: () => awareness.getStates(),
    setLocalStateField(key: string, cursor: Record<string, unknown> | null) {
      if (cursor) {
        active.set(awareness, owner);
        awareness.setLocalStateField(key, { ...cursor, field: id });
      } else if (active.get(awareness) === owner) {
        active.delete(awareness);
        if (awareness.getLocalState()) awareness.setLocalStateField(key, null);
      }
    },
    on: awareness.on.bind(awareness),
    off: awareness.off.bind(awareness),
  } as Awareness;
}
export function bindRich(field: XmlFragment, awareness: Awareness, id: string) {
  const { doc, mapping } = initProseMirrorDoc(field, schema);
  return {
    doc,
    plugins: [
      ySyncPlugin(field, { mapping }),
      yCursorPlugin(cursorChannel(awareness, id), {
        awarenessStateFilter: (local, remote, state) =>
          local !== remote &&
          state?.cursor?.field === id &&
          state.cursor.anchor &&
          state.cursor.head,
        cursorBuilder(user) {
          const cursor = document.createElement('span');
          cursor.className = 'richCaret';
          cursor.style.setProperty('--caret', color(user.color));
          cursor.dataset.name = String(user.name || 'Editor').slice(0, 50);
          cursor.setAttribute('aria-hidden', 'true');
          return cursor;
        },
        selectionBuilder: user => ({ style: 'background-color:' + color(user.color) + '30' }),
      }),
      yUndoPlugin(),
    ],
  };
}

export function stopTyping(state: EditorState) {
  yUndoPluginKey.getState(state)?.undoManager.stopCapturing();
}
