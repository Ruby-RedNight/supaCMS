import { useLiveDoc } from './live';
import { bindRich, remoteRich, undoRich, redoRich, stopTyping } from './rich-binding';
import { useLayoutEffect, useRef, useState } from 'react';
import { EditorView } from 'prosemirror-view';
import { EditorState, TextSelection, type Command } from 'prosemirror-state';
import { history, redo, undo, undoDepth, redoDepth } from 'prosemirror-history';
import { keymap } from 'prosemirror-keymap';
import { InputRule, inputRules, undoInputRule } from 'prosemirror-inputrules';
import { baseKeymap, toggleMark, splitBlockAs } from 'prosemirror-commands';
import {
  Bold,
  Italic,
  Underline,
  Strikethrough,
  Code,
  Link2,
  Undo2,
  Redo2,
  Maximize2,
  Minimize2,
  X,
} from 'lucide-react';
import {
  blockAttrs,
  styles,
  readPortable,
  writePortable,
  schema,
  stableKeys,
  validLink,
  type Annotation,
} from './portable';
import type { Props } from './fields';
import { text, type Item } from './types';
import { usePage } from './hub';
import 'prosemirror-view/style/prosemirror.css';
import './rich.css';

const marks = [
  ['strong', 'Bold', Bold],
  ['em', 'Italic', Italic],
  ['underline', 'Underline', Underline],
  ['strike-through', 'Strikethrough', Strikethrough],
  ['code', 'Inline code', Code],
] as const;
const shortcuts: Record<string, string> = {
  '#': 'h1',
  '##': 'h2',
  '###': 'h3',
  '>': 'blockquote',
  '-': 'bullet',
  '*': 'bullet',
  '1.': 'number',
};
function styleBlock(style: string, erase = 0): Command {
  return (state, dispatch) => {
    const { from, to } = state.selection;
    const tr = state.tr;
    state.doc.nodesBetween(from, to, (node, pos) => {
      if (node.isBlock) tr.setNodeMarkup(pos, undefined, { ...node.attrs, ...blockAttrs(style) });
    });
    if (erase) tr.delete(from - erase, from);
    dispatch?.(tr.scrollIntoView());
    return true;
  };
}
const enter: Command = (state, dispatch) => {
  const block = state.selection.$from.parent;
  if (!block.content.size && (block.attrs.listItem || block.attrs.style !== 'normal'))
    return styleBlock('normal')(state, dispatch);
  return splitBlockAs((node, atEnd) => ({
    type: node.type,
    attrs: atEnd && !node.attrs.listItem ? blockAttrs('normal') : { ...node.attrs, key: null },
  }))(state, dispatch);
};
function linkRange(state: EditorState) {
  const { from, to, $from } = state.selection;
  const annotation = schema.marks.annotation;
  const mark =
    annotation.isInSet($from.nodeAfter?.marks || []) ||
    (from === to && annotation.isInSet($from.nodeBefore?.marks || []));
  if (!mark) return { from, to };
  // A single definition can be reused in separate phrases. Expand only
  // through adjacent runs, including any bold/italic boundaries.
  let start = from,
    end = to;
  if (from === to) {
    while (start > $from.start()) {
      const before = state.doc.resolve(start).nodeBefore;
      if (!before || !mark.isInSet(before.marks)) break;
      start -= before.nodeSize;
    }
    while (end < $from.end()) {
      const after = state.doc.resolve(end).nodeAfter;
      if (!after || !mark.isInSet(after.marks)) break;
      end += after.nodeSize;
    }
  }
  return { from: start, to: end, link: mark.attrs.link as Annotation };
}
type Range = ReturnType<typeof linkRange>;
function LinkPanel({
  client,
  range,
  apply,
  close,
}: {
  client: Props['client'];
  range: Range;
  apply: (link?: Annotation) => void;
  close: () => void;
}) {
  const old = range.link;
  const [internal, setInternal] = useState(old?.kind === 'internal');
  const [url, setUrl] = useState(old?.kind === 'external' ? old.href : '');
  const [entry, setEntry] = useState(old?.kind === 'internal' ? old.entry : '');
  const [query, search] = useState('');
  const feed = usePage<Item>(client, '/v1/entries', {});
  const valid = internal ? !!entry : validLink(url.trim());
  function submit() {
    if (!valid) return;
    const base = { _type: 'link' as const, _key: crypto.randomUUID() };
    apply(
      internal
        ? {
            ...base,
            kind: 'internal',
            entry,
            ...(old?.kind === 'internal' && old.entry === entry && old.fragment
              ? { fragment: old.fragment }
              : {}),
          }
        : { ...base, kind: 'external', href: url.trim() },
    );
  }
  return (
    <div
      className="linkPanel"
      onKeyDown={e => {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          close();
        }
        if (e.key === 'Enter' && e.target instanceof HTMLInputElement) {
          e.preventDefault();
          submit();
        }
      }}
    >
      <select
        aria-label="Link type"
        value={internal ? 'entry' : 'url'}
        onChange={e => setInternal(e.target.value === 'entry')}
      >
        <option value="url">Web address</option>
        <option value="entry">Entry</option>
      </select>
      {internal ? (
        <>
          <input
            autoFocus
            aria-label="Search entries"
            placeholder="Filter entries"
            value={query}
            onChange={e => search(e.target.value)}
          />
          <select
            aria-label="Link destination"
            value={entry}
            onChange={e => setEntry(e.target.value)}
          >
            <option value="">Choose entry…</option>
            {feed.rows
              .filter(
                i => i.id === entry || text(i.data).toLowerCase().includes(query.toLowerCase()),
              )
              .map(i => (
                <option key={i.id} value={i.id}>
                  {String(i.data.title || i.data.name || i.id)}
                </option>
              ))}
            {entry && !feed.rows.some(i => i.id === entry) && (
              <option value={entry}>{entry}</option>
            )}
          </select>
          {feed.tail}
        </>
      ) : (
        <input
          autoFocus
          type="text"
          aria-label="Link address"
          value={url}
          placeholder="https://…"
          onChange={e => setUrl(e.target.value)}
        />
      )}
      <button type="button" disabled={!valid} onClick={submit}>
        Apply link
      </button>
      {old && (
        <button type="button" onClick={() => apply()}>
          Remove link
        </button>
      )}
      <button type="button" aria-label="Close link editor" onClick={close}>
        <X size={16} />
      </button>
    </div>
  );
}
export default function RichEditor(
  p: Pick<Props, 'id' | 'value' | 'change' | 'disabled' | 'client' | 'focus'> & {
    inline?: { position: number; close: () => void };
  },
) {
  const live = useLiveDoc();
  const id = p.id.replace(/^inline-\//, 'field-/');
  const field = live?.ready && live.doc.share.has(id) ? live.doc.getXmlFragment(id) : null;
  const awareness = field ? live?.awareness : null;
  const historyUndo = field ? undoRich : undo;
  const historyRedo = field ? redoRich : redo;
  const priorSelection = useRef<{ id: string; anchor: number; head: number } | null>(null);
  const mount = useRef<HTMLDivElement>(null),
    box = useRef<HTMLDivElement>(null),
    view = useRef<EditorView | null>(null);
  const latest = useRef(p),
    last = useRef(p.value);
  latest.current = p;
  const [state, update] = useState<EditorState>();
  const [link, setLink] = useState<Range>();
  const [expanded, expand] = useState(false);
  const [menu, setMenu] = useState<{
    items: string[];
    index: number;
    length: number;
    x: number;
    y: number;
  }>();
  const active = useRef(menu);
  active.current = menu;
  function run(cmd: Command) {
    const v = view.current!;
    if (latest.current.disabled) return;
    if (field) stopTyping(v.state);
    cmd(v.state, v.dispatch, v);
    v.focus();
  }
  function openLink() {
    const range = linkRange(view.current!.state);
    if (range.from === range.to) return false;
    setLink(range);
    return true;
  }
  function slash(v: EditorView) {
    const { $from, empty } = v.state.selection;
    const value = $from.parent.textContent;
    if (
      !empty ||
      !v.hasFocus() ||
      $from.parentOffset !== value.length ||
      !/^\/[a-z0-9 ]*$/i.test(value)
    )
      return setMenu(undefined);
    const items = Object.keys(styles).filter(k =>
      styles[k].toLowerCase().includes(value.slice(1).toLowerCase()),
    );
    if (!items.length) return setMenu(undefined);
    const rect = v.coordsAtPos($from.pos),
      bounds = mount.current!.getBoundingClientRect();
    setMenu({
      items,
      index: 0,
      length: value.length,
      x: Math.max(0, Math.min(rect.left - bounds.left, bounds.width - 195)),
      y:
        (rect.bottom + items.length * 32 + 24 > window.innerHeight &&
        rect.top > items.length * 32 + 160
          ? rect.top - items.length * 32 - 18
          : rect.bottom + 4) - bounds.top,
    });
  }
  useLayoutEffect(() => {
    const binding = field && awareness ? bindRich(field, awareness, id) : null;
    last.current = p.value;
    const v = new EditorView(mount.current!, {
      attributes: {
        id: p.id,
        role: 'textbox',
        'aria-label': 'Formatted text',
        'aria-multiline': 'true',
      },
      editable: () => !latest.current.disabled,
      state: EditorState.create({
        doc: binding?.doc ?? readPortable(p.value),
        plugins: [
          ...(binding?.plugins ?? [history()]),
          stableKeys(binding ? remoteRich : undefined),
          inputRules({
            rules: [
              new InputRule(/^(#{1,3}|>|-|\*|1\.) $/, (state, m, start, end) =>
                state.tr
                  .delete(start, end)
                  .setNodeMarkup(state.selection.$from.before(), undefined, {
                    ...state.selection.$from.parent.attrs,
                    ...blockAttrs(shortcuts[m[1]]),
                  }),
              ),
            ],
          }),
          keymap({
            'Mod-a': (state, dispatch) => {
              dispatch?.(
                state.tr.setSelection(
                  TextSelection.create(state.doc, 1, state.doc.content.size - 1),
                ),
              );
              return true;
            },
            'Mod-b': toggleMark(schema.marks.strong),
            'Mod-i': toggleMark(schema.marks.em),
            'Mod-u': toggleMark(schema.marks.underline),
            'Mod-z': historyUndo,
            'Shift-Mod-z': historyRedo,
            'Mod-y': historyRedo,
            'Mod-k': openLink,
            Enter: enter,
            Backspace: undoInputRule,
          }),
          keymap(baseKeymap),
        ],
      }),
      handleKeyDown(_, e) {
        const m = active.current;
        if (!m || e.isComposing) return false;
        if (e.key === 'Escape') setMenu(undefined);
        else if (e.key === 'Enter') run(styleBlock(m.items[m.index], m.length));
        else if (['ArrowUp', 'ArrowDown'].includes(e.key))
          setMenu({
            ...m,
            index: (m.index + (e.key === 'ArrowUp' ? -1 : 1) + m.items.length) % m.items.length,
          });
        else return false;
        return true;
      },
      handleDOMEvents: {
        focus() {
          latest.current.focus();
          setLink(undefined);
        },
        blur() {
          setMenu(undefined);
        },
      },
      dispatchTransaction(this: EditorView, tr) {
        const next = this.state.apply(tr);
        this.updateState(next);
        update(next);
        if (remoteRich(tr) && tr.docChanged) {
          setLink(undefined);
          setMenu(undefined);
        } else if (tr.docChanged || tr.selectionSet) slash(this);
        // The live provider observes the Yjs transaction once for every view.
        // Calling change here as well would echo a remote edit back as local.
        if (!binding && tr.docChanged) {
          last.current = text(writePortable(next.doc));
          latest.current.change(last.current);
        }
      },
    });
    view.current = v;
    update(v.state);
    const prior = priorSelection.current;
    priorSelection.current = null;
    if (prior?.id === p.id) {
      const resolve = (pos: number) => v.state.doc.resolve(Math.min(pos, v.state.doc.content.size));
      v.dispatch(
        v.state.tr.setSelection(TextSelection.between(resolve(prior.anchor), resolve(prior.head))),
      );
      v.focus();
    } else if (p.inline) {
      const pos = Math.max(1, Math.min(p.inline.position, v.state.doc.content.size - 1));
      v.dispatch(v.state.tr.setSelection(TextSelection.near(v.state.doc.resolve(pos))));
      v.focus();
    } else if (new URLSearchParams(location.hash.slice(1)).get('field') === p.id.slice(6)) {
      v.dom.scrollIntoView({ block: 'center' });
      v.focus();
    }
    return () => {
      if (v.hasFocus()) {
        const { anchor, head } = v.state.selection;
        priorSelection.current = { id: p.id, anchor, head };
      }
      view.current = null;
      v.destroy();
    };
  }, [p.id, field, awareness]);
  useLayoutEffect(() => {
    const v = view.current!;
    v.setProps({ editable: () => !p.disabled });
  }, [p.disabled]);
  useLayoutEffect(() => {
    const v = view.current!;
    if (!field && last.current !== p.value) {
      last.current = p.value;
      const doc = readPortable(p.value);
      if (!doc.eq(v.state.doc)) {
        v.updateState(EditorState.create({ doc, plugins: v.state.plugins }));
        update(v.state);
        setLink(undefined);
        setMenu(undefined);
      }
    }
  }, [p.value, field]);
  useLayoutEffect(() => {
    if (!expanded) return;
    // A manual popover enters the top layer but does not isolate keyboard focus.
    const siblings: HTMLElement[] = [];
    for (
      let node: HTMLElement | null = box.current;
      node && node !== document.body;
      node = node.parentElement
    ) {
      for (const el of node.parentElement!.children) {
        if (el !== node && el instanceof HTMLElement && !el.inert) {
          siblings.push(el);
          el.inert = true;
        }
      }
    }
    return () => {
      for (const el of siblings) el.inert = false;
    };
  }, [expanded]);
  const attrs = state?.selection.$from.parent.attrs;
  return (
    <div
      className="writer"
      ref={box}
      popover="manual"
      onKeyDownCapture={e => {
        if (e.key === 'Escape' && !menu && !link && p.inline) {
          e.preventDefault();
          e.stopPropagation();
          p.inline.close();
        }
        if (e.key === 'Escape' && !menu && !link && expanded) {
          e.preventDefault();
          e.stopPropagation();
          box.current!.hidePopover();
          expand(false);
          view.current?.focus();
        }
      }}
    >
      {state && (
        <div className="writeTools">
          <div className="writeBar">
            <select
              disabled={p.disabled}
              aria-label="Paragraph style"
              value={attrs?.listItem || attrs?.style}
              onChange={e => run(styleBlock(e.target.value))}
            >
              {Object.entries(styles).map(([key, name]) => (
                <option key={key} value={key}>
                  {name}
                </option>
              ))}
            </select>
            {marks.map(([key, name, Icon]) => {
              const type = schema.marks[key],
                { empty, from, to, $from } = state.selection;
              return (
                <button
                  type="button"
                  key={key}
                  title={name}
                  aria-label={name}
                  disabled={p.disabled}
                  aria-pressed={
                    empty
                      ? !!type.isInSet(state.storedMarks || $from.marks())
                      : state.doc.rangeHasMark(from, to, type)
                  }
                  onMouseDown={e => e.preventDefault()}
                  onClick={() => run(toggleMark(type))}
                >
                  <Icon size={16} />
                </button>
              );
            })}
            <button
              type="button"
              title="Select text to link (Ctrl/⌘ K)"
              aria-label="Edit link"
              disabled={p.disabled || (state.selection.empty && !linkRange(state).link)}
              onMouseDown={e => e.preventDefault()}
              onClick={openLink}
            >
              <Link2 size={16} />
            </button>
            <div className="writeActions">
              <button
                type="button"
                aria-label="Undo typing"
                title="Undo"
                disabled={p.disabled || !(field ? undoRich(state) : undoDepth(state))}
                onMouseDown={e => e.preventDefault()}
                onClick={() => run(historyUndo)}
              >
                <Undo2 size={16} />
              </button>
              <button
                type="button"
                aria-label="Redo typing"
                title="Redo"
                disabled={p.disabled || !(field ? redoRich(state) : redoDepth(state))}
                onMouseDown={e => e.preventDefault()}
                onClick={() => run(historyRedo)}
              >
                <Redo2 size={16} />
              </button>
              {!p.inline && (
                <button
                  type="button"
                  aria-label={expanded ? 'Exit focus mode' : 'Focus mode'}
                  title="Focus mode"
                  onClick={() => {
                    if (expanded) box.current!.hidePopover();
                    else box.current!.showPopover();
                    expand(!expanded);
                    view.current!.focus();
                  }}
                >
                  {expanded ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
                </button>
              )}
            </div>
          </div>
          {link && !p.disabled && (
            <LinkPanel
              client={p.client}
              range={link}
              close={() => view.current!.focus()}
              apply={value => {
                run((state, dispatch) => {
                  const tr = state.tr.removeMark(link.from, link.to, schema.marks.annotation);
                  if (value)
                    tr.addMark(link.from, link.to, schema.mark('annotation', { link: value }));
                  dispatch?.(tr);
                  return true;
                });
              }}
            />
          )}
        </div>
      )}
      <div className="writeBody">
        <div ref={mount} />
        {menu && (
          <div className="slashMenu" style={{ left: menu.x, top: menu.y }}>
            {menu.items.map((k, i) => (
              <button
                type="button"
                key={k}
                aria-pressed={i === menu.index}
                onMouseDown={e => e.preventDefault()}
                onClick={() => run(styleBlock(k, menu.length))}
              >
                {styles[k]}
              </button>
            ))}
          </div>
        )}
      </div>
      <small>Type / for styles · Select text to format or link</small>
    </div>
  );
}
