import { Destination, isDestination } from './destination';
import {
  type ReactNode,
  type Dispatch,
  type SetStateAction,
  useEffect,
  useRef,
  useState,
} from 'react';
import {
  Menu,
  GalleryHorizontal,
  ListChecks,
  CircleHelp,
  MousePointerClick,
  Link2,
  Columns2,
  LayoutGrid,
  ShoppingBag,
  ArrowRightLeft,
  Heading2,
  Image,
  Quote,
  Type,
  MessageSquare,
  Shapes,
  X,
  ArrowDown,
  ArrowUp,
  ChevronDown,
  Copy,
  GripVertical,
  Plus,
  Trash2,
  Undo2,
} from 'lucide-react';
import type { SupaCMS } from '@supacms/client';
import { Blocks, Picker } from './fields';
import { label, text, type Schema, type Data } from './types';
import { contentPreset } from './block-types';
import { blockName, controlsFor, moveAcross, rowsOf, type Row } from './structured-slots';
import { ReferenceList } from './reference-list';
import './structured.css';

const icons: Record<string, typeof Type> = {
  navigation: Menu,
  link: Link2,
  submenu: Menu,
  slide: Image,
  carousel: GalleryHorizontal,
  form: ListChecks,
  input: Type,
  faq: CircleHelp,
  question: CircleHelp,
  cta: MousePointerClick,
  columns: Columns2,
  grid: LayoutGrid,
  'product-grid': ShoppingBag,
  testimonial: Quote,
  text: Type,
  heading: Heading2,
  quote: Quote,
  image: Image,
  callout: MessageSquare,
};

type Props = {
  client: SupaCMS;
  can: (s: string) => boolean;
  schema: Schema;
  value: string;
  change: (v: string) => void;
  id: string;
  disabled: boolean;
  focus: () => void;
};
type Selection = { key: string; field?: string; child?: string };
type Source = { field: string; key: string };
type Slot = {
  key: string;
  name: string;
  collapsed: Set<string>;
  fold: Dispatch<SetStateAction<Set<string>>>;
  targets: (key: string) => { key: string; name: string }[];
  transfer: (source: Source, to: string, offset?: number) => void;
  start: (source?: Source) => void;
  incoming?: Source;
  dragging?: string;
};
type Removed = { row: Row; index: number };
const record = (value: unknown): value is Data =>
  !!value && typeof value === 'object' && !Array.isArray(value);
function initial(schema: Schema): Data {
  const entries: [string, unknown][] = [];
  for (const [key, s] of Object.entries(schema.properties || {})) {
    if (key === '_key') continue;
    if (s.const !== undefined) entries.push([key, s.const]);
    else if (s.default !== undefined) entries.push([key, s.default]);
    else if (schema.required?.includes(key) && s.type === 'array') entries.push([key, []]);
    else if (schema.required?.includes(key) && s.properties) entries.push([key, initial(s)]);
  }
  return Object.fromEntries(entries);
}
function summary(row: Row, schema: Schema) {
  const fields = schema.properties || {};
  const key = ['title', 'heading', 'headline', 'name', 'text', ...Object.keys(fields)].find(
    k =>
      k !== '_key' &&
      k !== 'kind' &&
      !fields[k]?.['x-cms-asset'] &&
      !fields[k]?.['x-cms-reference'] &&
      typeof row[k] === 'string' &&
      row[k].trim(),
  );
  return key ? String(row[key]).slice(0, 95) : schema.title || 'Untitled block';
}
function parseRows(value: string): Row[] | undefined {
  try {
    return rowsOf(JSON.parse(value || '[]'));
  } catch {
    // Keep malformed legacy values available for direct correction.
  }
}
function unassign(obj: Data, key: string, value: unknown) {
  const changed = { ...obj, [key]: value };
  if (value === undefined) delete changed[key];
  return changed;
}

function ObjectControls({
  p,
  schema,
  obj,
  change,
  id,
}: {
  p: Props;
  schema: Schema;
  obj: Data;
  change: (o: Data) => void;
  id: string;
}) {
  const [source, start] = useState<Source>();
  const [folds, setFolds] = useState(() => new Map<string, Set<string>>());
  const [notice, announce] = useState('');
  const fields = Object.entries(schema.properties || {});
  const slots = fields.flatMap(([key, s]) =>
    s['x-cms-keyed'] && s.items?.properties ? [{ key, name: s.title || label(key) }] : [],
  );
  function transfer(item: Source, to: string, offset?: number) {
    start(undefined);
    if (p.disabled) return;
    const next = moveAcross(obj, schema, item.field, to, item.key, offset);
    if (!next) return;
    setFolds(old => {
      const result = new Map(old);
      const sourceKeys = new Set(old.get(item.field)),
        targetKeys = new Set(old.get(to));
      if (sourceKeys.delete(item.key)) targetKeys.add(item.key);
      else targetKeys.delete(item.key);
      result.set(item.field, sourceKeys);
      result.set(to, targetKeys);
      return result;
    });
    change(next);
    announce('Moved to ' + slots.find(s => s.key === to)?.name);
    requestAnimationFrame(() => {
      document
        .getElementById(id + '-' + encodeURIComponent(to) + '-row-' + item.key)
        ?.querySelector<HTMLButtonElement>('.blockFold')
        ?.focus();
    });
  }
  function slot(key: string, name: string): Slot {
    return {
      key,
      name,
      collapsed: folds.get(key) ?? new Set(),
      fold: next =>
        setFolds(old => {
          const result = new Map(old);
          result.set(key, typeof next === 'function' ? next(old.get(key) ?? new Set()) : next);
          return result;
        }),
      targets: k => slots.filter(s => moveAcross(obj, schema, key, s.key, k)),
      dragging: source?.field === key ? source.key : undefined,
      incoming:
        source && moveAcross(obj, schema, source.field, key, source.key) ? source : undefined,
      start,
      transfer,
    };
  }
  return (
    <div
      className="blockFields"
      data-link={(obj.kind === 'link' && isDestination(schema.properties?.href)) || undefined}
      data-columns={slots.length > 1 || undefined}
    >
      {fields.map(([key, s]) => {
        if (key === '_key') return null;
        const value = obj[key],
          name = s.title || label(key),
          control = id + '-' + encodeURIComponent(key),
          required = !!schema.required?.includes(key);
        const set = (v: unknown) => change(unassign(obj, key, v));
        const nested = {
          client: p.client,
          disabled: p.disabled,
          focus: p.focus,
          can: p.can,
          id: control,
          schema: s,
          value: text(value),
        };
        const common = { id: control, required, disabled: p.disabled, 'aria-label': name };
        const references = s.type === 'array' && s.items?.['x-cms-reference'];
        const options = s.enum ?? (s.type === 'boolean' ? [true, false] : null);
        const numeric = s.type === 'number' || s.type === 'integer';
        const destination = isDestination(s);
        const linkTarget =
          key === 'target' &&
          isDestination(schema.properties?.href) &&
          options?.includes('_blank') &&
          options.includes('_self');
        const multiline =
          !destination &&
          s.type === 'string' &&
          ((s.maxLength ?? 0) > 160 || /body|description|summary|text/i.test(key));
        return (
          <div
            className="blockProperty"
            key={key}
            data-property={key}
            data-destination={destination || undefined}
            data-slot={s['x-cms-keyed'] || undefined}
          >
            <label htmlFor={control} className={required ? 'blockRequired' : undefined}>
              {name}
            </label>
            {destination ? (
              <Destination
                client={p.client}
                schema={s}
                id={control}
                name={name}
                disabled={p.disabled}
                required={required}
                value={value}
                change={(v, caption) => {
                  if (caption && !obj.label && schema.properties?.label?.type === 'string') {
                    change({
                      ...obj,
                      [key]: v,
                      label: caption.slice(0, schema.properties.label.maxLength ?? 90),
                    });
                  } else set(v);
                }}
              />
            ) : s.const !== undefined ? (
              <output>{text(s.const)}</output>
            ) : s['x-cms-reference'] || (s['x-cms-asset'] && p.can('asset:read')) ? (
              <Picker {...nested} change={v => set(v || undefined)} />
            ) : references &&
              (value === undefined ||
                (Array.isArray(value) && value.every(v => typeof v === 'string'))) ? (
              <ReferenceList
                {...nested}
                model={references}
                name={name}
                values={value ?? []}
                change={set}
              />
            ) : options ? (
              <select
                {...common}
                value={
                  value === undefined
                    ? linkTarget && s.default === '_self'
                      ? String(options.indexOf('_self'))
                      : ''
                    : String(options.findIndex(v => JSON.stringify(v) === JSON.stringify(value)))
                }
                onChange={e =>
                  set(e.target.value === '' ? undefined : options[Number(e.target.value)])
                }
              >
                {!(linkTarget && s.default === '_self') && <option value="">Choose…</option>}
                {options.map((o, i) => (
                  <option value={i} key={i}>
                    {linkTarget && o === '_blank'
                      ? 'New tab'
                      : linkTarget && o === '_self'
                        ? 'Same tab'
                        : typeof o === 'boolean'
                          ? o
                            ? 'Yes'
                            : 'No'
                          : text(o)}
                  </option>
                ))}
              </select>
            ) : numeric ? (
              <input
                {...common}
                type="number"
                value={text(value)}
                min={s.minimum}
                max={s.maximum}
                step={s.multipleOf ?? (s.type === 'integer' ? 1 : 'any')}
                onChange={e =>
                  set(Number.isFinite(e.target.valueAsNumber) ? e.target.valueAsNumber : undefined)
                }
              />
            ) : multiline ? (
              <textarea
                {...common}
                rows={3}
                value={text(value)}
                minLength={s.minLength}
                maxLength={s.maxLength}
                onChange={e => set(e.target.value)}
              />
            ) : s.type === 'string' ? (
              <input
                {...common}
                type={s.format === 'email' ? 'email' : s.format === 'date' ? 'date' : 'text'}
                value={text(value)}
                minLength={s.minLength}
                maxLength={s.maxLength}
                onChange={e => set(e.target.value)}
              />
            ) : s['x-cms-richtext'] ? (
              <Blocks {...nested} change={v => set(JSON.parse(v))} />
            ) : s['x-cms-keyed'] && s.items?.properties ? (
              <StructuredBlocks
                {...nested}
                slot={slot(key, name)}
                change={v => set(JSON.parse(v))}
              />
            ) : s.properties ? (
              required || record(value) ? (
                <>
                  <ObjectControls
                    p={p}
                    id={control}
                    schema={s}
                    obj={record(value) ? value : initial(s)}
                    change={set}
                  />
                  {!required && (
                    <button disabled={p.disabled} type="button" onClick={() => set(undefined)}>
                      Clear {name}
                    </button>
                  )}
                </>
              ) : (
                <button
                  id={control}
                  aria-label={'Add ' + name}
                  type="button"
                  disabled={p.disabled}
                  onClick={() => set(initial(s))}
                >
                  Add {name}
                </button>
              )
            ) : (
              <JSONControl {...common} value={value} set={set} />
            )}
            {s.description && !s['x-cms-keyed'] && <small>{s.description}</small>}
          </div>
        );
      })}
      {notice && (
        <small className="slotNotice" role="status">
          {notice}
        </small>
      )}
    </div>
  );
}

// Keep an incomplete JSON edit visible and block form submission until it parses.
function JSONControl({
  value,
  set,
  ...input
}: {
  value: unknown;
  set: (v: unknown) => void;
  id: string;
  disabled: boolean;
  required: boolean;
}) {
  const [raw, edit] = useState<string>();
  return (
    <textarea
      className="json"
      {...input}
      rows={4}
      value={raw ?? text(value)}
      onChange={e => {
        const v = e.target.value;
        try {
          const parsed = v.trim() ? JSON.parse(v) : undefined;
          e.target.setCustomValidity('');
          edit(undefined);
          set(parsed);
        } catch {
          e.target.setCustomValidity('Enter valid JSON.');
          edit(v);
        }
      }}
    />
  );
}
type InlineBlocks = {
  selected?: string;
  adding: boolean;
  cancelPicker: () => void;
  preview: (row: Row) => ReactNode;
};
// The nested inputs stay mounted while folded. Open just the requested path
// so selecting a rendered block never changes unrelated disclosure state.
function reveal(id: string, { key, field, child }: Selection) {
  const parent = document.getElementById(id + '-row-' + key);
  if (!parent) return;
  const open = (row: HTMLElement) =>
    row
      .querySelector<HTMLButtonElement>(
        ':scope > .structuredHead > .blockFold[aria-expanded=false]',
      )
      ?.click();
  open(parent);
  const targetId = field ? parent.id + '-' + encodeURIComponent(field) : '';
  const row = child ? document.getElementById(targetId + '-row-' + child) : null;
  if (row) open(row);
  requestAnimationFrame(() => {
    const el = row ?? (field ? document.getElementById(targetId) : null) ?? parent;
    // A user may already be typing by the time the folded controls are painted.
    if (
      !el.isConnected ||
      (el.contains(document.activeElement) &&
        document.activeElement?.matches('input,select,textarea'))
    )
      return;
    el.scrollIntoView({ block: 'nearest' });
    if (field && !child && el.matches('.blockAdd:not([aria-expanded="true"]):enabled')) {
      el.click();
      return;
    }
    const control = el.matches('button')
      ? el
      : el.querySelector<HTMLElement>(
          ':scope > div > .blockFields :is(input,textarea,select,button):enabled',
        );
    control?.focus({ preventScroll: true });
  });
}
export function StructuredBlocks(
  p: Props & { inline?: InlineBlocks; slot?: Slot; selection?: Selection },
) {
  const { slot } = p;
  useEffect(() => {
    if (slot) return;
    function focus(event: Event) {
      const detail = (event as CustomEvent<Selection & { id: string }>).detail;
      if (detail?.id === p.id) reveal(p.id, detail);
    }
    document.addEventListener('supacms:focus-block', focus);
    return () => document.removeEventListener('supacms:focus-block', focus);
  }, [p.id, !!slot]);
  useEffect(() => {
    if (p.selection) reveal(p.id, p.selection);
  }, [p.id, p.selection?.key, p.selection?.field, p.selection?.child]);
  const rows = parseRows(p.value);
  const [localCollapsed, localFold] = useState<Set<string>>(
    () =>
      new Set(
        p.inline ? rows?.filter(row => row._key !== p.inline?.selected).map(row => row._key) : [],
      ),
  );
  const collapsed = slot?.collapsed ?? localCollapsed,
    fold = slot?.fold ?? localFold;
  const [removed, remember] = useState<Removed[]>([]);
  const [destination, highlight] = useState('');
  const [choosing, choose] = useState(p.inline?.adding ?? false);
  const trigger = useRef<HTMLButtonElement>(null);
  const drag = useRef<string>('');
  const moving = () => (slot ? slot.dragging : drag.current);
  const schema = p.schema.items;
  if (!rows || !schema?.properties)
    return (
      <textarea
        id={p.id}
        className="json"
        disabled={p.disabled}
        rows={7}
        value={p.value}
        onFocus={p.focus}
        onChange={e => p.change(e.target.value)}
      />
    );
  const preset = contentPreset(schema);
  const fields = preset?.properties ?? schema.properties;
  const discriminator = ['kind', '_type', 'type'].find(key => {
    const field = fields[key];
    return (
      field?.type === 'string' &&
      field.const === undefined &&
      field.enum?.length &&
      field.enum.every(v => typeof v === 'string')
    );
  });
  const types = discriminator ? (fields[discriminator].enum as string[]) : [];
  const registered = schema['x-cms-ui']?.widget === 'registered-block';
  const showPicker = types.length > 1 || (registered && !!types.length);
  const title = slot?.name ?? p.schema.title;
  const last = removed.at(-1);
  const showLimits =
    (registered || preset) && (p.schema.maxItems !== undefined || !!p.schema.minItems);
  const full = rows.length >= (p.schema.maxItems ?? Infinity);
  const singleMenu =
    full && p.schema.maxItems === 1 && types.length === 1 && types[0] === 'navigation';
  const write = (next: Row[]) => {
    if (!p.disabled) p.change(text(next));
  };
  function toggle(key: string, close: boolean) {
    fold(old => {
      const next = new Set(old);
      if (close) next.add(key);
      else next.delete(key);
      return next;
    });
  }
  const move = (from: number, to: number) => {
    if (p.disabled || from < 0 || to < 0 || from === to || to >= rows.length) return;
    const next = [...rows];
    next.splice(to, 0, ...next.splice(from, 1));
    write(next);
  };
  const insert = (index: number, row: Row) => {
    if (full || p.disabled) return;
    const next = [...rows];
    next.splice(index, 0, row);
    write(next);
    toggle(row._key, false);
    requestAnimationFrame(() => {
      const root = document.getElementById(p.id + '-row-' + row._key);
      if (root?.contains(document.activeElement)) return;
      root
        ?.querySelector<HTMLElement>(
          ':scope > div > .blockFields :is(input,textarea,select,button):enabled',
        )
        ?.focus();
    });
  };
  const add = (kind?: string) => {
    choose(false);
    insert(rows.length, {
      ...initial(kind ? controlsFor(schema, kind) : schema),
      ...(preset && { text: '' }),
      ...(preset && kind === 'group' && { children: [] }),
      ...(discriminator && { [discriminator]: kind }),
      _key: crypto.randomUUID(),
    });
  };
  function cancel() {
    choose(false);
    trigger.current?.focus();
    p.inline?.cancelPicker();
  }
  return (
    <div
      className="structured"
      onFocus={p.focus}
      data-container={slot?.key}
      data-accept={!!slot?.incoming || undefined}
      onDragOver={e => {
        if (!slot?.incoming || p.disabled) return;
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = 'move';
      }}
      onDrop={e => {
        if (!slot?.incoming || p.disabled) return;
        e.preventDefault();
        e.stopPropagation();
        const target = (e.target as HTMLElement).closest<HTMLElement>('.structuredRow');
        const offset =
          target?.parentElement === e.currentTarget
            ? rows.findIndex(r => r._key === target.dataset.rowKey)
            : undefined;
        slot.transfer(slot.incoming, slot.key, offset);
      }}
    >
      {!singleMenu && (showLimits || rows.length > 1) && (
        <div className="blockCount">
          <small>
            {rows.length}
            {p.schema.maxItems !== undefined ? ' of ' + p.schema.maxItems : ''}{' '}
            {registered && types.includes('link')
              ? types.includes('submenu')
                ? 'items'
                : 'links'
              : p.schema.maxItems === 1
                ? 'block'
                : 'blocks'}
            {p.schema.minItems ? ' · Minimum ' + p.schema.minItems : ''}
          </small>
          {rows.length > 1 && (
            <button
              type="button"
              onClick={() => fold(collapsed.size ? new Set() : new Set(rows.map(row => row._key)))}
            >
              {collapsed.size ? 'Expand all' : 'Collapse all'}
            </button>
          )}
        </div>
      )}
      {showLimits && rows.length === 0 && (
        <small className="containerLimits">{types.map(k => blockName(schema, k)).join(', ')}</small>
      )}
      {rows.map((row, index) => {
        const kind = discriminator ? text(row[discriminator] ?? (preset ? 'text' : '')) : '';
        const controls = controlsFor(schema, kind);
        const targets = slot?.targets(row._key) ?? [];
        const canDrag = rows.length > 1 || targets.length > 0;
        const closed = collapsed.has(row._key);
        const rowId = p.id + '-row-' + row._key;
        const remove = () => {
          remember(old => [...old, { row, index }]);
          toggle(row._key, false);
          write(rows.filter(x => x !== row));
        };
        return (
          <div
            className="structuredRow"
            data-row-key={row._key}
            key={row._key}
            id={rowId}
            data-place={
              destination === row._key
                ? rows.findIndex(r => r._key === moving()) < index
                  ? 'after'
                  : 'before'
                : undefined
            }
            onDragOver={e => {
              if (!moving() || p.disabled) return;
              e.preventDefault();
              e.stopPropagation();
              e.dataTransfer.dropEffect = 'move';
              highlight(row._key === moving() ? '' : row._key);
            }}
            onDrop={e => {
              if (!moving() || p.disabled) return;
              e.preventDefault();
              e.stopPropagation();
              move(
                rows.findIndex(r => r._key === moving()),
                index,
              );
              drag.current = '';
              slot?.start();
              highlight('');
            }}
            onInvalidCapture={() => toggle(row._key, false)}
          >
            <div className="structuredHead">
              {!p.disabled && (!singleMenu || canDrag) && (
                <button
                  type="button"
                  className="blockGrip"
                  disabled={!canDrag}
                  draggable={canDrag}
                  aria-label="Drag block"
                  title="Drag or use Alt and the arrow keys"
                  onKeyDown={e => {
                    if (e.altKey && ['ArrowUp', 'ArrowDown'].includes(e.key)) {
                      e.preventDefault();
                      move(index, index + (e.key === 'ArrowUp' ? -1 : 1));
                    }
                  }}
                  onDragStart={e => {
                    e.stopPropagation();
                    drag.current = row._key;
                    slot?.start({ field: slot.key, key: row._key });
                    e.dataTransfer.effectAllowed = 'move';
                    e.dataTransfer.setData('application/x-supacms-block', row._key);
                    const root = document.getElementById(rowId);
                    if (root) e.dataTransfer.setDragImage(root, 14, 16);
                  }}
                  onDragEnd={() => {
                    slot?.start();
                    drag.current = '';
                    highlight('');
                  }}
                >
                  <GripVertical />
                </button>
              )}
              <button
                type="button"
                className="blockFold"
                id={singleMenu ? p.id : undefined}
                aria-expanded={!closed}
                aria-controls={rowId + '-body'}
                aria-label={(closed ? 'Expand' : 'Collapse') + ' block ' + (index + 1)}
                onClick={() => toggle(row._key, !closed)}
              >
                <ChevronDown />
                {kind && <strong>{blockName(schema, kind)}</strong>}
                <span title={summary(row, controls)}>{summary(row, controls)}</span>
              </button>
              {!p.disabled && (
                <>
                  {!singleMenu && (
                    <>
                      <button
                        type="button"
                        aria-label="Move block up"
                        title="Move up"
                        disabled={!index}
                        onClick={() => move(index, index - 1)}
                      >
                        <ArrowUp />
                      </button>
                      <button
                        type="button"
                        aria-label="Move block down"
                        title="Move down"
                        disabled={index === rows.length - 1}
                        onClick={() => move(index, index + 1)}
                      >
                        <ArrowDown />
                      </button>
                      <button
                        type="button"
                        aria-label="Duplicate block"
                        title="Duplicate block"
                        disabled={full}
                        onClick={() =>
                          insert(index + 1, { ...structuredClone(row), _key: crypto.randomUUID() })
                        }
                      >
                        <Copy />
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    aria-label="Remove block"
                    title="Remove block"
                    disabled={rows.length <= (p.schema.minItems ?? 0)}
                    onClick={remove}
                  >
                    <Trash2 />
                  </button>
                </>
              )}
            </div>
            {slot && !p.disabled && targets.length > 0 && (
              <div className="slotMoves">
                {targets.map(target => (
                  <button
                    key={target.key}
                    type="button"
                    onClick={() => slot.transfer({ field: slot.key, key: row._key }, target.key)}
                  >
                    <ArrowRightLeft />
                    Move to {target.name}
                  </button>
                ))}
              </div>
            )}
            {p.inline?.preview(row)}
            <div id={rowId + '-body'} hidden={closed}>
              <ObjectControls
                p={p}
                schema={controls}
                obj={row}
                id={rowId}
                change={value => write(rows.map(r => (row === r ? { ...value, _key: r._key } : r)))}
              />
            </div>
          </div>
        );
      })}
      {last && !p.disabled && !rows.some(r => r._key === last.row._key) && (
        <div className="blockUndo" role="status">
          <span>Removed {summary(last.row, schema)}</span>
          <button
            type="button"
            disabled={full}
            onClick={() => {
              insert(last.index, last.row);
              remember(old => old.slice(0, -1));
            }}
          >
            <Undo2 />
            Undo
          </button>
        </div>
      )}
      {!p.disabled && !singleMenu && (
        <button
          type="button"
          ref={trigger}
          aria-expanded={showPicker ? choosing && !full : undefined}
          className="blockAdd"
          aria-label={title ? 'Add to ' + title : 'Add block'}
          id={p.id}
          disabled={full}
          onClick={() => (choosing ? cancel() : showPicker ? choose(true) : add(types[0]))}
        >
          <Plus />
          {title ? 'Add to ' + title : 'Add block'}
        </button>
      )}
      {choosing && !p.disabled && !full && (
        <div
          className="blockChooser"
          role="group"
          aria-label="Choose block type"
          onKeyDown={e => {
            if (e.key === 'Escape') {
              e.stopPropagation();
              e.preventDefault();
              cancel();
            }
          }}
        >
          <div className="blockCount">
            Choose block type
            <button type="button" onClick={cancel} aria-label="Cancel block insertion">
              <X />
            </button>
          </div>
          {types.map((type, i) => {
            const Icon = Object.hasOwn(icons, type) ? icons[type] : Shapes;
            return (
              <button key={type} type="button" autoFocus={i === 0} onClick={() => add(type)}>
                <Icon />
                {blockName(schema, type)}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
