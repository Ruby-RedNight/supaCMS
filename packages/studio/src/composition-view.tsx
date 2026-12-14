import { LibraryBlock, type PublishedPage } from './site-library';

import { useEffect, useRef, useState, type DragEvent } from 'react';
import { Backpack, Shirt, GripVertical, Plus } from 'lucide-react';
import { registeredBlockFields, type SupaCMS, type RegisteredBlock } from '@supacms/client';
import { compositionRegistry, type CompositionRenderer } from './composition';
import { moveAcross, rowsOf } from './structured-slots';
import { label, text, type Item, type Data, type Schema } from './types';
import './composition.css';

function Flask({ strokeWidth }: { strokeWidth: number }) {
  return (
    <svg
      viewBox="0 0 24 24"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      fill="none"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="8" y="2" width="8" height="3" rx="1" />
      <path d="M9 5v2l-2 2v11a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2V9l-2-2V5M7 11h10M7 18h10M16 3h1a3 3 0 0 1 0 6" />
    </svg>
  );
}
function Product({
  id,
  client,
  snapshot,
  published,
}: {
  published?: boolean;
  id: string;
  client: SupaCMS;
  snapshot?: Item | null;
}) {
  const [draft, set] = useState<Data>();
  const data = snapshot === undefined ? draft : snapshot?.model === 'products' ? snapshot.data : {};
  useEffect(() => {
    if (snapshot !== undefined) return;
    const ac = new AbortController();
    client
      .raw('get', published ? '/v1/content/{id}' : '/v1/entries/{id}', {
        path: { id },
        signal: ac.signal,
      })
      .then(e => {
        if (!ac.signal.aborted) set(e.model === 'products' ? e.data : {});
      })
      .catch(() => {
        if (!ac.signal.aborted) set({});
      });
    return () => ac.abort();
  }, [client, id, snapshot, published]);
  const Icon = data?.icon === 'shell' ? Shirt : data?.icon === 'flask' ? Flask : Backpack;
  return (
    <span className="gearCard" data-review-entry={id}>
      <span className="gearIcon" data-gear={text(data?.icon)}>
        <Icon strokeWidth={1.25} />
      </span>
      <strong>{data ? text(data.title) || 'Product unavailable' : 'Loading product…'}</strong>
      <small>{text(data?.detail)}</small>
    </span>
  );
}
export type BlockTarget = { key: string; field?: string; child?: string };
export function blockTarget(target: Element): BlockTarget | undefined {
  const key = target.closest<HTMLElement>('[data-composition-key]')?.dataset.compositionKey;
  if (!key) return;
  return {
    key,
    field: target.closest<HTMLElement>('[data-slot]')?.dataset.slot,
    child: target.closest<HTMLElement>('[data-child]')?.dataset.child,
  };
}
type Props = {
  page?: PublishedPage;
  snapshots?: ReadonlyMap<string, Item | null>;
  reviewRow?: (key: string) => React.ReactNode;
  client: SupaCMS;
  value: unknown;
  schema: Schema;
  choose?: (target: BlockTarget) => void;
  change?: (rows: Data[]) => void;
};
export function CompositionView({
  client,
  value,
  schema,
  choose,
  change,
  reviewRow,
  snapshots,
  page,
}: Props) {
  const drag = useRef<BlockTarget | undefined>(undefined);
  const [over, highlight] = useState('');
  const rows = rowsOf(value) ?? [];
  function finish() {
    drag.current = undefined;
    highlight('');
  }
  function drop(parent: Data, slot: string, offset: number) {
    const source = drag.current;
    if (!source?.child || !source.field || source.key !== parent._key || !schema.items) return;
    if (source.field !== slot)
      return moveAcross(parent, schema.items, source.field, slot, source.child, offset);
    const list = rowsOf(parent[slot]);
    if (!list) return;
    const index = list.findIndex(r => r._key === source.child);
    if (index < 0) return;
    const next = [...list];
    next.splice(offset, 0, ...next.splice(index, 1));
    return { ...parent, [slot]: next };
  }
  function render(row: Data, item: Schema, root: boolean) {
    const kind = text(row.kind);
    const def = registeredBlockFields(item, kind);
    if (!def) return <span>{label(kind)} unavailable</span>;
    const key = text(row._key);
    function slot(name: string) {
      const children = rowsOf(row[name]) ?? [];
      const field = def?.fields[name] as Schema;
      const marker = key + '/' + name;
      const target = (e: DragEvent) => {
        const child = (e.target as Element).closest<HTMLElement>('[data-child]')?.dataset.child;
        return child ? children.findIndex(c => c._key === child) : children.length;
      };
      return (
        <span
          className="compositionSlot"
          data-slot={name}
          data-over={over === marker || undefined}
          onDragOver={e => {
            if (!change || !drop(row, name, target(e))) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';
            highlight(marker);
          }}
          onDrop={e => {
            if (!change) return;
            e.preventDefault();
            const next = drop(row, name, target(e));
            if (next) change(rows.map(r => (r === row ? next : r)));
            finish();
          }}
        >
          {children.map(child => (
            <span
              key={child._key}
              className="compositionChild"
              data-child={child._key}
              draggable={!!change}
              onDragStart={e => {
                if (!change) return;
                drag.current = { key, field: name, child: child._key };
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData('text/plain', child._key);
              }}
              onDragEnd={finish}
            >
              {change && <GripVertical className="cardGrip" size={17} />}
              {render(child, field.items ?? {}, false)}
            </span>
          ))}
          {choose && children.length < (field.maxItems ?? Infinity) && (
            <button
              type="button"
              className="addToSlot"
              onClick={e => {
                e.stopPropagation();
                choose({ key, field: name });
              }}
            >
              <Plus size={14} />
              Add {field.title || label(name)}
            </button>
          )}
        </span>
      );
    }
    const renderer: CompositionRenderer = {
      library: b => <LibraryBlock row={b} client={client} page={page} />,
      feature: b => (
        <span className="featureCard" data-tone={text(b.tone)}>
          {b.eyebrow ? <small>{text(b.eyebrow)}</small> : null}
          <strong>{text(b.heading) || 'Feature'}</strong>
          {text(b.body)}
        </span>
      ),
      testimonial: b => (
        <span className="testimonialCard">
          <span>“{text(b.quote) || 'Testimonial'}”</span>
          {b.author ? <cite>— {text(b.author)}</cite> : null}
        </span>
      ),
      products: b => (
        <span className="gearGrid">
          {b.heading ? <strong>{text(b.heading)}</strong> : null}
          <span className="gearList" data-count={text(b.count)}>
            {Array.isArray(b.products) && b.products.length
              ? b.products.map(id => (
                  <Product
                    published={!!page}
                    snapshot={snapshots?.get(id)}
                    key={id}
                    id={id}
                    client={client}
                  />
                ))
              : 'Choose products'}
          </span>
        </span>
      ),
      columns: b => (
        <span className="compositionColumns" data-split={text(b.split)} data-order={text(b.mobile)}>
          {slot('left')}
          {slot('right')}
        </span>
      ),
      grid: b => (
        <span className="compositionGrid" data-count={text(b.count)}>
          {b.heading ? <strong>{text(b.heading)}</strong> : null}
          {slot('cards')}
        </span>
      ),
    };
    // A project can provide its own local renderer. Contracts without one
    // still have a readable preview and fully editable form fields.
    const local = compositionRegistry.get(kind);
    if (
      local &&
      Object.entries(local.fields).every(([name, field]) => {
        const actual = def.fields[name] as Schema | undefined;
        return (
          actual &&
          actual.type === field.type &&
          (field.type !== 'array' ||
            actual.items?.['x-cms-reference'] === (field.items as Schema)['x-cms-reference'])
        );
      }) &&
      (root || (kind !== 'columns' && kind !== 'grid'))
    )
      return compositionRegistry.render(row as RegisteredBlock, renderer);
    return <LibraryBlock client={client} row={row} schema={{ items: item }} page={page} />;
  }
  return (
    <div className="compositionView" data-editable={!!choose || undefined}>
      {rows.map(row => (
        <div
          key={row._key}
          className="compositionRow"
          id={page ? 'block-' + row._key : undefined}
          data-composition-key={row._key}
          tabIndex={choose ? 0 : undefined}
          role={choose ? 'group' : undefined}
          aria-label={choose ? 'Edit ' + label(text(row.kind)) : undefined}
          onKeyDown={e => {
            if (choose && e.target === e.currentTarget && e.key === 'Enter')
              choose({ key: row._key });
          }}
          onClick={e => {
            const hit = blockTarget(e.target as Element);
            if (hit && choose) choose(hit);
          }}
        >
          {render(row, schema.items ?? {}, true)}
          {reviewRow?.(row._key)}
        </div>
      ))}
    </div>
  );
}
