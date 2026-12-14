import { useEffect, useRef, useState, useId, type ReactNode } from 'react';
import type { Props as FieldProps } from './fields';
import { Picker } from './fields';
import { usePage } from './hub';
import { text, label, type Item } from './types';
import {
  tones,
  kinds,
  type PageRow,
  type Section,
  badLink,
  safeHref,
  sharedSectionsModel,
} from './layout';
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  Copy,
  GripVertical,
  Image,
  LayoutTemplate,
  Link2,
  Layers,
  Megaphone,
  PanelTop,
  Plus,
  Quote,
  Trash2,
  Type,
  Undo2,
  X,
} from 'lucide-react';

import type { SupaCMS } from '@supacms/client';
import { ImageAsset } from './media';

import './builder.css';
import { LinkedControls, Resolved, Promote } from './shared-controls';
import { isSharedItem, useShared } from './shared';

function sections(value: unknown): PageRow[] {
  return Array.isArray(value)
    ? value.filter(
        row =>
          row &&
          typeof row._key === 'string' &&
          (row.kind === 'shared' || kinds.includes(row.kind)),
      )
    : [];
}
export function invalidLayout(value: unknown) {
  return sections(value).some(row => row.kind !== 'shared' && badLink(row));
}
function Content({ row, client, preview }: { row: Section; client: SupaCMS; preview: boolean }) {
  const href = safeHref(row.href);
  return (
    <div className="pageSlice" data-kind={row.kind} data-tone={row.tone || 'paper'}>
      {row.image && (
        <div className="sliceImage" role="img" aria-label={row.alt || 'Section image'}>
          <ImageAsset client={client} id={row.image} />
        </div>
      )}
      {row.kind === 'image' && !row.image && preview && (
        <div className="sliceMissing">Choose an image</div>
      )}
      {row.kind === 'quote' ? (
        <>
          <blockquote>{row.body}</blockquote>
          {row.heading && <cite>{row.heading}</cite>}
        </>
      ) : (
        <>
          {row.heading && <h3>{row.heading}</h3>}
          {row.body && <p>{row.body}</p>}
        </>
      )}
      {row.linkLabel &&
        (preview ? (
          <span className="sliceLink">{row.linkLabel} ↗</span>
        ) : (
          href && (
            <a href={href} className="sliceLink">
              {row.linkLabel} ↗
            </a>
          )
        ))}
    </div>
  );
}
type PageProps = { client: SupaCMS; value: unknown };

type RenderSection = (
  section: Section,
  source: { entry?: string; revision?: number; index: number; path: string },
  content: ReactNode,
) => ReactNode;
export function PageSections({
  client,
  value,
  renderSection,
  snapshots,
  published,
}: PageProps & {
  published?: boolean;
  renderSection?: RenderSection;
  snapshots?: ReadonlyMap<string, Item | null>;
}) {
  function render(row: Section, source: Parameters<RenderSection>[1]) {
    const content = <Content row={row} client={client} preview={false} />;
    return renderSection ? renderSection(row, source, content) : content;
  }
  return (
    <>
      {sections(value).map((row, index) => {
        if (row.kind === 'shared' && snapshots?.has(row.reference)) {
          const item = snapshots.get(row.reference);
          return (
            <div key={row._key}>
              {item && isSharedItem(item) ? (
                render(item.data.section, {
                  entry: item.id,
                  revision: item.revision,
                  index,
                  path: '/section',
                })
              ) : (
                <small>Shared section unavailable in this version.</small>
              )}
            </div>
          );
        }
        return row.kind === 'shared' ? (
          <Resolved published={published} key={row._key} row={row} client={client}>
            {item =>
              render(item.data.section, {
                entry: item.id,
                revision: item.revision,
                index,
                path: '/section',
              })
            }
          </Resolved>
        ) : (
          <div key={row._key}>{render(row, { index, path: '/layout/' + index })}</div>
        );
      })}
    </>
  );
}
type Kind = Section['kind'];
const catalog: Record<Kind, { title: string; icon: typeof Image; example: Partial<Section> }> = {
  hero: {
    title: 'Hero',
    icon: PanelTop,
    example: { heading: 'A new adventure', body: 'A few words to set the scene.', tone: 'pine' },
  },
  text: {
    title: 'Text',
    icon: Type,
    example: { heading: 'Section heading', body: 'Tell the next part of your story.' },
  },
  quote: {
    title: 'Quote',
    icon: Quote,
    example: { body: 'A thought worth sharing.', tone: 'sand' },
  },
  callout: {
    title: 'Call to action',
    icon: Megaphone,
    example: { heading: 'Explore more', body: 'Where will you go next?', tone: 'pine' },
  },
  image: { title: 'Image', icon: Image, example: {} },
};
export function SectionKinds({ add }: { add: (row: Section) => void }) {
  return (
    <div className="sliceKinds">
      {kinds.map(kind => {
        const { icon: Icon, title, example } = catalog[kind];
        return (
          <button
            type="button"
            key={kind}
            onClick={() => add({ _key: '', tone: 'paper', kind, ...example })}
          >
            <Icon />
            {title}
          </button>
        );
      })}
    </div>
  );
}
function SharedTitle({ client, id }: { client: SupaCMS; id: string }) {
  const { item, error } = useShared(client, id);
  return item?.data.title || (error ? 'Unavailable' : 'Loading…');
}
function info(row: PageRow) {
  return row.kind === 'shared' ? { icon: Link2, title: 'Shared section' } : catalog[row.kind];
}
function title(row: PageRow) {
  if (row.kind === 'shared') return 'Shared section';
  return row.heading?.trim() || row.body?.trim() || info(row).title;
}
function rearrange(rows: PageRow[], from: number, to: number) {
  const next = [...rows];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}
function useReorder(rows: PageRow[], move: (from: number, to: number) => void) {
  const drag = useRef<string | undefined>(undefined);
  const [over, setOver] = useState('');
  return (i: number) => ({
    'data-drop': over === rows[i]._key ? true : undefined,
    onDragStart: (e: React.DragEvent) => {
      drag.current = rows[i]._key;
      e.dataTransfer.setData('text/plain', rows[i]._key);
      e.dataTransfer.effectAllowed = 'move';
    },
    onDragOver: (e: React.DragEvent) => {
      if (!drag.current) return;
      e.preventDefault();
      setOver(rows[i]._key);
    },
    onDrop: (e: React.DragEvent) => {
      if (!drag.current) return;
      e.preventDefault();
      const from = rows.findIndex(row => row._key === drag.current);
      if (from !== -1 && from !== i) move(from, i);
      setOver('');
      drag.current = undefined;
    },
    onDragEnd: () => {
      setOver('');
      drag.current = undefined;
    },
  });
}

export function PageCanvas({
  value,
  client,
  active,
  choose,
  change,
  limit = 50,
}: PageProps & {
  limit?: number;
  active?: string;
  choose?: (index: number) => void;
  change?: (value: string, key?: string) => void;
}) {
  const rows = sections(value);
  const [insertAt, setInsertAt] = useState<number>();
  const menu = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (insertAt !== undefined) menu.current?.scrollIntoView({ block: 'nearest' });
  }, [insertAt]);
  function inserter(at: number) {
    if (!change || rows.length >= limit) return null;
    if (at === insertAt)
      return (
        <div
          className="canvasKinds"
          ref={menu}
          onKeyDown={event => {
            if (event.key === 'Escape') setInsertAt(undefined);
          }}
        >
          <div className="sectionPickerHead">
            <b>Insert section</b>
            <button
              className="icon"
              type="button"
              aria-label="Close insert menu"
              onClick={() => setInsertAt(undefined)}
            >
              <X />
            </button>
          </div>
          <SectionKinds
            add={row => {
              const next = [...rows];
              const id = crypto.randomUUID();
              next.splice(at, 0, { ...row, _key: id });
              setInsertAt(undefined);
              change(text(next), id);
            }}
          />
        </div>
      );
    return rows.length ? (
      <button
        type="button"
        className="insertSlice"
        aria-label={'Insert after section ' + at}
        onClick={() => setInsertAt(at)}
      >
        <Plus />
      </button>
    ) : (
      <button type="button" className="startLayout" onClick={() => setInsertAt(0)}>
        <LayoutTemplate />
        Build page layout
      </button>
    );
  }
  const container = useRef<HTMLDivElement>(null);
  const index = rows.findIndex(row => row._key === active);
  useEffect(() => {
    if (active) container.current?.children[index]?.scrollIntoView({ block: 'nearest' });
  }, [active, index]);
  const drag = useReorder(rows, (from, to) => change?.(text(rearrange(rows, from, to))));
  return (
    <div ref={container} className="sectionCanvas">
      {rows.map((row, i) => (
        <div
          key={row._key}
          className="canvasRow"
          data-active={row._key === active}
          {...(change ? drag(i) : {})}
        >
          {row.kind === 'shared' ? (
            <Resolved client={client} row={row} published={!choose}>
              {item => <Content client={client} row={item.data.section} preview />}
            </Resolved>
          ) : (
            <Content client={client} row={row} preview />
          )}
          {choose && (
            <button
              type="button"
              className="pickSlice"
              aria-label={'Edit section ' + (i + 1) + ' · ' + info(row).title}
              draggable={!!change}
              onClick={() => {
                setInsertAt(undefined);
                choose(i);
              }}
            >
              <span>
                {change && <GripVertical />}
                {info(row).title}
              </span>
            </button>
          )}
          {inserter(i + 1)}
        </div>
      ))}
      {!rows.length && inserter(0)}
    </div>
  );
}

type BuilderProps = FieldProps & {
  model: string;
  name: string;
  entry: string;
  active?: string;
  activate: (id: string) => void;
};

function Library({
  client,
  model,
  name,
  entry,
  can,
  add,
  schema,
}: BuilderProps & { add: (row: PageRow) => void }) {
  const feed = usePage<Item>(client, '/v1/entries', { model });
  const shared = usePage<Item>(client, '/v1/entries', { model: sharedSectionsModel.id });
  const [query, search] = useState('');
  const supportsLinks =
    schema.items?.properties?.reference?.['x-cms-reference'] === sharedSectionsModel.id;
  const matches = (value: string) => value.toLowerCase().includes(query.toLowerCase());
  const pages = feed.rows
    .filter(item => item.id !== entry)
    .flatMap(source =>
      sections(source.data[name]).flatMap(row => {
        const page = String(source.data.title || source.data.name || source.id);
        return row.kind !== 'shared' && matches(page + ' ' + title(row) + ' ' + info(row).title)
          ? [{ row, page, source }]
          : [];
      }),
    );
  const available = shared.rows
    .filter(isSharedItem)
    .filter(item => matches(item.data.title + ' ' + title(item.data.section)));
  return (
    <div className="sliceLibrary">
      <small>
        Copy a section to edit independently.
        {supportsLinks ? ' Link it to share updates across pages.' : ''}
      </small>
      <input
        type="search"
        placeholder="Filter by page or section"
        aria-label="Filter saved sections"
        value={query}
        onChange={e => search(e.target.value)}
      />
      {available.map(item => (
        <div className="libraryOption" key={item.id}>
          <button type="button" onClick={() => add(item.data.section)}>
            <b>{item.data.title}</b>
            <small>Shared · Copy</small>
          </button>
          {supportsLinks && (
            <button
              type="button"
              aria-label={'Link ' + item.data.title}
              onClick={() => add({ _key: '', kind: 'shared', reference: item.id })}
            >
              <Link2 />
              Link
            </button>
          )}
        </div>
      ))}
      {shared.tail}
      {pages.map(({ row, page, source }) => (
        <div className="libraryOption" key={source.id + ':' + row._key}>
          <button type="button" onClick={() => add(row)}>
            <b>{title(row)}</b>
            <small>
              {page} · {info(row).title} · Copy
            </small>
          </button>
          {supportsLinks && (
            <Promote
              client={client}
              can={can}
              row={row}
              source={source}
              name={name}
              onLinked={add}
            />
          )}
        </div>
      ))}
      {!pages.length && !available.length && !feed.busy && !shared.busy && (
        <small>No matching sections on loaded pages.</small>
      )}
      {feed.tail}
    </div>
  );
}

export function SectionProperties({
  client,
  can,
  value,
  change,
  disabled = false,
}: Pick<FieldProps, 'client' | 'can'> & {
  value: Section;
  change: (row: Section) => void;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <fieldset className="standaloneSection" disabled={disabled}>
      <Properties
        p={{ id, client, can, focus: () => {}, disabled }}
        row={value}
        patch={fields => change({ ...value, ...fields })}
      />
    </fieldset>
  );
}
export function CanonicalSection(p: FieldProps) {
  const row: Section | undefined = p.value ? JSON.parse(p.value) : undefined;
  return (
    <div tabIndex={-1} id={p.id} onFocus={p.focus}>
      {row ? (
        <>
          <strong>{info(row).title}</strong>
          <SectionProperties
            client={p.client}
            can={p.can}
            value={row}
            disabled={p.disabled}
            change={next => p.change(text(next))}
          />
          {badLink(row) && <small role="alert">Check the button label and URL.</small>}
        </>
      ) : (
        !p.disabled && (
          <SectionKinds add={next => p.change(text({ ...next, _key: crypto.randomUUID() }))} />
        )
      )}
    </div>
  );
}
export function SectionPreview({ value, client }: PageProps) {
  return value ? <Content client={client} row={value as Section} preview /> : null;
}
function Properties({
  row,
  patch,
  p,
}: {
  row: Section;
  patch: (fields: Partial<Section>) => void;
  p: Pick<FieldProps, 'client' | 'can' | 'id' | 'focus' | 'disabled'>;
}) {
  const image = row.kind === 'image';
  const quote = row.kind === 'quote';
  const action = row.kind === 'hero' || row.kind === 'callout';
  return (
    <div className="sliceControls">
      {!image && (
        <label>
          {quote ? 'Attribution' : 'Heading'}
          <input
            value={row.heading || ''}
            maxLength={160}
            onChange={e => patch({ heading: e.target.value })}
          />
        </label>
      )}
      <label>
        {quote ? 'Quotation' : image ? 'Caption' : 'Section text'}
        <textarea
          rows={3}
          maxLength={6000}
          value={row.body || ''}
          onChange={e => patch({ body: e.target.value })}
        />
      </label>
      {(image || row.kind === 'hero') && p.can('asset:read') && (
        <>
          <Picker
            {...p}
            id={p.id + '-' + row._key}
            schema={{ type: 'string', 'x-cms-asset': true }}
            value={row.image || ''}
            change={v => patch({ image: v || undefined, ...(!v ? { alt: undefined } : {}) })}
          />
          {row.image && (
            <label>
              Image description
              <input
                value={row.alt || ''}
                maxLength={500}
                onChange={e => patch({ alt: e.target.value })}
              />
            </label>
          )}
        </>
      )}
      {action && (
        <>
          <label>
            Button label
            <input
              maxLength={80}
              value={row.linkLabel || ''}
              onChange={e => patch({ linkLabel: e.target.value || undefined })}
            />
          </label>
          <label>
            Button URL
            <input
              type="url"
              maxLength={2048}
              placeholder="https://…"
              value={row.href || ''}
              onChange={e => patch({ href: e.target.value || undefined })}
            />
          </label>
        </>
      )}
      <div className="sectionTones" role="group" aria-label="Section colors">
        {tones.map(t => (
          <button
            type="button"
            key={t}
            aria-pressed={(row.tone || 'paper') === t}
            onClick={() => patch({ tone: t })}
          >
            <span data-tone={t} />
            {label(t)}
          </button>
        ))}
      </div>
    </div>
  );
}

export function PageBuilder(p: BuilderProps) {
  const rows = sections(JSON.parse(p.value || '[]'));
  const [adding, setAdding] = useState(false);
  const [reuse, setReuse] = useState(false);
  const [removed, setRemoved] = useState<{ row: PageRow; index: number }>();
  const selected = rows.findIndex(row => row._key === p.active);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (selected >= 0) list.current?.children[selected]?.scrollIntoView({ block: 'nearest' });
  }, [selected, p.active]);
  const full = rows.length >= (p.schema.maxItems ?? 50);
  function commit(next: PageRow[], index: number) {
    if (p.disabled) return;
    p.change(text(next));
    p.activate(next[index]?._key || '');
    setAdding(false);
  }
  function insert(row: PageRow, index: number) {
    if (full) return;
    const next = [...rows];
    next.splice(index, 0, { ...row, _key: crypto.randomUUID() });
    commit(next, index);
  }
  function add(row: PageRow) {
    insert(row, selected < 0 ? rows.length : selected + 1);
  }
  function move(from: number, to: number) {
    if (!p.disabled && to >= 0 && to < rows.length) p.change(text(rearrange(rows, from, to)));
  }
  const drag = useReorder(rows, move);
  return (
    <div className="pageBuilder" id={p.id} tabIndex={-1} onFocus={p.focus}>
      <div className="sectionList" ref={list}>
        {rows.map((row, i) => {
          const { icon: Icon, title: kind } = info(row);
          const open = i === selected;

          return (
            <div
              key={row._key}
              className="sectionCard"
              data-active={open}
              {...(!p.disabled ? drag(i) : {})}
            >
              <div className="sectionHeading">
                {!p.disabled && (
                  <span draggable title="Drag to reorder">
                    <GripVertical />
                  </span>
                )}
                <button
                  type="button"
                  aria-expanded={open}
                  onClick={() => {
                    p.activate(open ? '' : row._key);
                    setAdding(false);
                  }}
                >
                  <Icon />
                  <span>
                    <small>{kind}</small>
                    <b>
                      {row.kind === 'shared' ? (
                        <SharedTitle client={p.client} id={row.reference} />
                      ) : (
                        title(row)
                      )}
                    </b>
                  </span>
                  <ChevronDown />
                </button>
              </div>
              {open && (
                <fieldset disabled={p.disabled}>
                  <div className="sectionActions">
                    <button
                      type="button"
                      title="Move up"
                      aria-label="Move section up"
                      disabled={!i}
                      onClick={() => move(i, i - 1)}
                    >
                      <ArrowUp />
                    </button>
                    <button
                      type="button"
                      title="Move down"
                      aria-label="Move section down"
                      disabled={i === rows.length - 1}
                      onClick={() => move(i, i + 1)}
                    >
                      <ArrowDown />
                    </button>
                    <button
                      type="button"
                      title="Duplicate section"
                      aria-label="Duplicate section"
                      disabled={full}
                      onClick={() => insert(row, i + 1)}
                    >
                      <Copy />
                      Duplicate
                    </button>
                    <button
                      type="button"
                      title="Remove section"
                      aria-label="Remove section"
                      disabled={rows.length <= (p.schema.minItems || 0)}
                      onClick={() => {
                        setRemoved({ row, index: i });
                        commit(
                          rows.filter(r => r !== row),
                          -1,
                        );
                      }}
                    >
                      <Trash2 />
                    </button>
                  </div>

                  {row.kind === 'shared' ? (
                    <Resolved row={row} client={p.client}>
                      {item => (
                        <LinkedControls
                          item={item}
                          client={p.client}
                          can={p.can}
                          detach={local =>
                            commit(
                              rows.map(r => (r === row ? { ...local, _key: r._key } : r)),
                              i,
                            )
                          }
                        />
                      )}
                    </Resolved>
                  ) : (
                    <>
                      <Properties
                        row={row}
                        p={p}
                        patch={fields =>
                          commit(
                            rows.map(r => (r === row ? { ...r, ...fields } : r)),
                            i,
                          )
                        }
                      />

                      {p.schema.items?.properties?.reference?.['x-cms-reference'] ===
                        sharedSectionsModel.id && (
                        <Promote
                          client={p.client}
                          can={p.can}
                          row={row}
                          name={p.name}
                          onLinked={linked =>
                            commit(
                              rows.map(r => (r === row ? linked : r)),
                              i,
                            )
                          }
                        />
                      )}
                    </>
                  )}
                </fieldset>
              )}
              {row.kind !== 'shared' && badLink(row) && (
                <div className="badSectionLink" role="alert">
                  Provide a button label and a complete HTTP or HTTPS address, or clear both.
                </div>
              )}
            </div>
          );
        })}
      </div>
      {removed && (
        <div className="undoSlice">
          <span>Section removed</span>
          <button
            type="button"
            disabled={p.disabled || full}
            onClick={() => {
              const next = [...rows];
              const at = Math.min(removed.index, rows.length);
              next.splice(at, 0, removed.row);
              commit(next, at);
              setRemoved(undefined);
            }}
          >
            <Undo2 />
            Undo
          </button>
        </div>
      )}
      {!p.disabled && (
        <div className="sectionAdder">
          {adding && !full ? (
            <>
              <div className="sectionPickerHead">
                <button type="button" aria-pressed={!reuse} onClick={() => setReuse(false)}>
                  New section
                </button>
                <button type="button" aria-pressed={reuse} onClick={() => setReuse(true)}>
                  <Layers />
                  Reuse
                </button>
                <button
                  type="button"
                  aria-label="Close section menu"
                  onClick={() => setAdding(false)}
                >
                  <X />
                </button>
              </div>
              {reuse ? <Library {...p} add={add} /> : <SectionKinds add={add} />}
            </>
          ) : (
            <button
              className="addSlice"
              type="button"
              disabled={full}
              aria-label="Add section"
              onClick={() => {
                setReuse(false);
                setAdding(true);
              }}
            >
              <Plus />
              {full
                ? 'Section limit reached'
                : selected >= 0 && selected < rows.length - 1
                  ? 'Insert after section ' + (selected + 1)
                  : 'Add section'}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
