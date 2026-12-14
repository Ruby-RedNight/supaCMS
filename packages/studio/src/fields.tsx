import { lazy, Suspense, useState } from 'react';
import { createPortal } from 'react-dom';
import type { SupaCMS } from '@supacms/client';
import { Modal } from './releases';
import { Media } from './media';
import { usePage } from './hub';
import { type Item, type Schema, text } from './types';
import { StructuredBlocks } from './structured';
import type { Paragraph } from './portable';
export const RichEditor = lazy(() => import('./rich'));
export type Props = {
  client: SupaCMS;
  can: (s: string) => boolean;
  schema: Schema;
  value: string;
  change: (v: string) => void;
  id: string;
  disabled: boolean;
  focus: () => void;
};
export function Picker(p: Props) {
  const [open, toggle] = useState(false);
  const model = p.schema['x-cms-reference'];
  const pick = (v: string) => {
    p.change(v);
    toggle(false);
  };
  return (
    <>
      <div className="commands">
        <button
          type="button"
          id={p.id}
          onFocus={p.focus}
          disabled={p.disabled}
          onClick={() => toggle(true)}
        >
          {model ? 'Choose entry' : 'Choose media'}
        </button>
        {p.value && (
          <button type="button" disabled={p.disabled} onClick={() => pick('')}>
            Clear
          </button>
        )}
      </div>
      <small>{p.value}</small>
      {open &&
        createPortal(
          <Modal
            title={model ? 'Choose entry' : 'Choose media'}
            close={() => toggle(false)}
            busy={false}
          >
            {model ? (
              <References client={p.client} model={model} pick={pick} />
            ) : (
              <Media client={p.client} can={p.can} pick={pick} />
            )}
          </Modal>,
          document.body,
        )}
    </>
  );
}
function References({
  client,
  model,
  pick,
}: {
  client: SupaCMS;
  model: string;
  pick: (v: string) => void;
}) {
  const feed = usePage<Item>(client, '/v1/entries', { model });
  const [q, set] = useState('');
  return (
    <>
      <input
        type="search"
        aria-label="Find entry"
        placeholder="Filter loaded entries"
        value={q}
        onChange={e => set(e.target.value)}
      />
      {feed.rows
        .filter(e => (e.id + text(e.data)).toLowerCase().includes(q.toLowerCase()))
        .map(e => (
          <button type="button" className="feedRow" key={e.id} onClick={() => pick(e.id)}>
            {String(e.data.title || e.data.name || e.id)} <small>{e.id}</small>
          </button>
        ))}
      {feed.tail}
    </>
  );
}
export function Blocks(p: Props) {
  return p.schema['x-cms-richtext'] ? (
    <Suspense fallback={<div style={{ minHeight: 260 }}>Loading editor…</div>}>
      <RichEditor {...p} />
    </Suspense>
  ) : (
    <StructuredBlocks {...p} />
  );
}
export function formatted(value: unknown) {
  if (!Array.isArray(value)) return text(value);
  let count = 0;
  return value.map((b: Paragraph) => {
    if (b?._type !== 'block' || !Array.isArray(b.children)) return null;
    count = b.listItem === 'number' ? count + 1 : 0;
    return (
      <span
        key={b._key}
        className={'paragraph ' + b.style}
        style={{ paddingInlineStart: Math.max(0, (b.level || 1) - 1) + 'em' }}
      >
        {count ? count + '. ' : b.listItem ? '• ' : ''}
        <span data-copy="">
          {b.children.map(s => {
            const link = b.markDefs?.find(l => s.marks.includes(l._key));
            return (
              <span
                key={s._key}
                title={link?.kind === 'internal' ? link.entry : link?.href}
                className={
                  s.marks
                    .filter(m =>
                      ['strong', 'em', 'code', 'underline', 'strike-through'].includes(m),
                    )
                    .join(' ') + (link ? ' underline' : '')
                }
              >
                {s.text}
              </span>
            );
          })}
        </span>
      </span>
    );
  });
}
