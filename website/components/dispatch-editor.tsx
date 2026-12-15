'use client';
import { useState, useRef, useLayoutEffect } from 'react';
import {
  ArrowUp,
  ArrowDown,
  Copy,
  Trash2,
  PencilLine,
  Plus,
  Undo2,
} from 'lucide-react';
import {
  change,
  childKinds,
  edition,
  kinds,
  options,
  schema,
  type Action,
  type Row,
} from '@/lib/dispatch';

const prints = {
  coast: 'Sunrise over a rocky inlet',
  lookout: 'A lookout tower over the forest',
  summit: 'Mountains above the valley',
};
type Update = (parent: string | null, action: Action) => void;
function Line({
  label,
  path,
  value,
  limit,
  onEdit,
}: {
  label: string;
  path: string;
  value: string;
  limit: number;
  onEdit: (value: string) => void;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ref.current!;
    function resize() {
      el.style.height = 'auto';
      el.style.height = String(el.scrollHeight) + 'px';
    }
    resize();
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, [value]);
  return (
    <span className="dp-line">
      <textarea
        ref={ref}
        aria-label={label}
        placeholder={label}
        rows={1}
        maxLength={limit}
        data-cms-entry="dispatch"
        data-cms-field={path}
        value={value}
        onChange={(e) => onEdit(e.target.value)}
      />
      <PencilLine size={15} aria-hidden="true" />
    </span>
  );
}

function BlockList({
  rows,
  parent = null,
  path = '/blocks',
  update,
}: {
  rows: Row[];
  parent?: string | null;
  path?: string;
  update?: Update;
}) {
  const config = parent ? options.children : options;
  const [kind, setKind] = useState<Row['kind']>('text');
  return (
    <div className="dp-list">
      {rows.map((row, i) => {
        const key = row._key;
        const pointer = path + '/' + i;
        const send = (action: Action) => update?.(parent, action);
        const label = row.kind + ' ' + (i + 1);
        function line(value: string, field: 'attribution' | 'text' = 'text') {
          return update ? (
            <Line
              label={label + ' ' + field}
              value={value}
              limit={field === 'text' ? 600 : 120}
              path={pointer + '/' + field}
              onEdit={(value) => send({ op: 'edit', key, field, value })}
            />
          ) : (
            value
          );
        }
        return (
          <section
            key={key}
            id={'row-' + key}
            data-block-key={key}
            className={'dp-block dp-' + row.kind}
          >
            {update && (
              <div className="dp-tools">
                <code>
                  {String(i + 1).padStart(2, '0')} / {row.kind}
                </code>
                <button
                  title="Move up"
                  aria-label={'Move ' + label + ' up'}
                  disabled={!i}
                  onClick={() => send({ op: 'move', key, by: -1 })}
                >
                  <ArrowUp />
                </button>
                <button
                  title="Move down"
                  aria-label={'Move ' + label + ' down'}
                  disabled={i === rows.length - 1}
                  onClick={() => send({ op: 'move', key, by: 1 })}
                >
                  <ArrowDown />
                </button>
                <button
                  title="Duplicate"
                  aria-label={'Duplicate ' + label}
                  disabled={rows.length >= config.maxItems}
                  onClick={() => send({ op: 'copy', key })}
                >
                  <Copy />
                </button>
                <button
                  title="Remove"
                  aria-label={'Remove ' + label}
                  disabled={rows.length <= config.minItems}
                  onClick={() => send({ op: 'remove', key })}
                >
                  <Trash2 />
                </button>
              </div>
            )}
            {row.kind === 'image' ? (
              <figure>
                <picture>
                  <img
                    width="1000"
                    height="600"
                    alt={prints[row.image]}
                    src={'/prints/' + row.image + '.svg'}
                  />
                </picture>
                {update && (
                  <select
                    aria-label={'Print for ' + label}
                    value={row.image}
                    onChange={(e) =>
                      send({
                        op: 'edit',
                        key,
                        field: 'image',
                        value: e.target.value,
                      })
                    }
                  >
                    {Object.keys(prints).map((print) => (
                      <option key={print}>{print}</option>
                    ))}
                  </select>
                )}
                <figcaption>{line(row.text)}</figcaption>
              </figure>
            ) : row.kind === 'quote' ? (
              <blockquote>
                {line(row.text)}
                <cite>{line(row.attribution, 'attribution')}</cite>
              </blockquote>
            ) : row.kind === 'group' ? (
              <>
                <h2>{line(row.text)}</h2>
                <BlockList
                  rows={row.children}
                  parent={key}
                  path={pointer + '/children'}
                  update={update}
                />
              </>
            ) : row.kind === 'heading' ? (
              <h2>{line(row.text)}</h2>
            ) : (
              <p>{line(row.text)}</p>
            )}
            {update && (
              <details>
                <summary>
                  <code>
                    {pointer} · {key}
                  </code>
                </summary>
                <pre>{JSON.stringify(row, null, 2)}</pre>
              </details>
            )}
          </section>
        );
      })}
      {update && (
        <div className="dp-add">
          <select
            aria-label={parent ? 'Child block type' : 'Block type'}
            value={kind}
            onChange={(e) => setKind(e.target.value as Row['kind'])}
          >
            {(parent ? childKinds : kinds).map((name) => (
              <option key={name}>{name}</option>
            ))}
          </select>
          <button
            disabled={rows.length >= config.maxItems}
            onClick={() => update(parent, { op: 'add', kind })}
          >
            <Plus size={16} /> {parent ? 'Add child' : 'Add block'}
          </button>
          <small>
            {rows.length} / {config.maxItems}
          </small>
        </div>
      )}
    </div>
  );
}

export function DispatchEditor() {
  const [draft, setDraft] = useState(edition);
  const [mode, setMode] = useState('Edit');
  const [past, setPast] = useState<Row[][]>([]);
  const [status, setStatus] = useState('Choose a line to begin.');
  const counter = useRef(0);
  const rows = mode === 'Original' ? edition : draft;
  const lastField = useRef<string | null>(null);
  function save(next: Row[], message: string, field: string | null = null) {
    // Keep a single undo step for contiguous typing in the same field.
    if (!field || lastField.current !== field)
      setPast((stack) => [...stack.slice(-49), draft]);
    lastField.current = field;
    setDraft(next);
    setStatus(message);
  }
  function update(parent: string | null, action: Action) {
    const next = change(
      draft,
      parent,
      action,
      () => 'local-' + ++counter.current,
    );
    const verb = {
      move: 'Moved',
      add: 'Added',
      copy: 'Duplicated',
      remove: 'Removed',
      edit: 'Edited',
    }[action.op];
    save(
      next,
      verb +
        ' ' +
        (action.op === 'add' ? action.kind : action.key) +
        ' in ' +
        (parent ? parent + '.children' : 'blocks') +
        '.',
      action.op === 'edit' && action.field !== 'image'
        ? action.key + '/' + action.field
        : null,
    );
  }
  return (
    <>
      <div className="dp-bar">
        {['Edit', 'Preview', 'Original'].map((name) => (
          <button
            key={name}
            aria-pressed={mode === name}
            onClick={() => {
              lastField.current = null;
              setMode(name);
            }}
          >
            {name}
          </button>
        ))}
        <button
          aria-label="Undo last change"
          disabled={!past.length}
          onClick={() => {
            lastField.current = null;
            setDraft(past[past.length - 1]);
            setPast(past.slice(0, -1));
            setStatus('Change undone.');
            setMode('Edit');
          }}
        >
          <Undo2 size={16} /> Undo
        </button>
        <button
          disabled={draft === edition}
          onClick={() => {
            save(edition, 'Restored the original.');
            setMode('Edit');
          }}
        >
          Reset
        </button>
      </div>
      <div className="dp-spread">
        <article>
          <BlockList
            rows={rows}
            update={mode === 'Edit' ? update : undefined}
          />
        </article>
        <aside>
          <p className="mono-label">
            {mode === 'Original' ? 'ORIGINAL' : 'LOCAL DRAFT'} / {rows.length}{' '}
            BLOCKS
          </p>
          <h2>Page order</h2>
          <ol>
            {rows.map((row, i) => (
              <li key={row._key}>
                <a href={'#row-' + row._key}>
                  <code>[{i}]</code> {row.kind} <code>{row._key}</code>
                </a>
                {row.kind === 'group' && (
                  <ol>
                    {row.children.map((child, j) => (
                      <li key={child._key}>
                        <a href={'#row-' + child._key}>
                          <code>[{j}]</code> {child.kind}
                          <code>{child._key}</code>
                        </a>
                      </li>
                    ))}
                  </ol>
                )}
              </li>
            ))}
          </ol>
          <p>
            The number is the array index. The name on the right is{' '}
            <code>_key</code>. Move a block to see which one changes.
          </p>
          <output>
            {mode === 'Original' ? 'Viewing the untouched edition.' : status}
          </output>
          <details>
            <summary>Inspect page JSON</summary>
            <pre>
              {JSON.stringify(
                { id: 'dispatch', data: { blocks: rows } },
                null,
                2,
              )}
            </pre>
          </details>
          <details>
            <summary>Inspect the field schema</summary>
            <p>
              The page accepts 1–10 blocks. Each group accepts 1–4 text, quote
              or callout blocks. The editor checks these limits separately.
            </p>
            <pre>{JSON.stringify(schema, null, 2)}</pre>
          </details>
        </aside>
      </div>
    </>
  );
}
