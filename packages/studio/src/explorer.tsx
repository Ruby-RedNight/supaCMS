import { useState, useRef, useEffect } from 'react';
import {
  Plus,
  Search,
  FileText,
  X,
  ArrowUpDown,
  ChevronRight,
  Upload,
  PenLine,
  PackagePlus,
  Archive,
  Download,
  Copy,
  CalendarClock,
} from 'lucide-react';
import { Landscape } from './landscape';
import { headline, label, statuses, type Item, type Model, errorText } from './types';
import { type Access, type Intent, Modal, dateLabel, post } from './releases';
import { fieldSource } from '@supacms/client/preview';

type Props = Access & {
  model: Model;
  models: Model[];
  items: Item[];
  demo: boolean;
  archive: boolean;
  changeModel: (m: Model) => void;
  create?: () => void;
  select: (i: Item) => void;
  stage: (items: Item[], intent: Intent) => void;
  done: (msg: string) => void;
  busy: boolean;
  more?: () => void;
};
const verbs = {
  unpublish: 'Unpublish',
  archive: 'Archive',
  unarchive: 'Restore',
  duplicate: 'Duplicate',
  edit: 'Edit drafts',
};
type Action = keyof typeof verbs;
const notes = {
  unpublish: 'Remove the selected published versions from delivery. Drafts and history are kept.',
  archive: 'Move these drafts to the archive. You can restore them later.',
  unarchive: 'Return these archived entries to the collection as drafts.',
  duplicate:
    'Create independent drafts with new IDs. Existing paths and unique values may need to change.',
  edit: 'Replace a shared field in every selected draft. Published versions stay unchanged.',
};
function Batch({
  action,
  rows,
  model,
  client,
  actor,
  can,
  close,
  done,
}: Access & {
  action: Action;
  rows: Item[];
  model: Model;
  close: () => void;
  done: (message: string) => void;
}) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const fields = Object.entries(model.schema.properties ?? {}).filter(
    ([k, s]) =>
      ['string', 'number', 'integer', 'boolean'].includes(s.type ?? '') &&
      (can('admin') || !actor.policy?.write_fields || actor.policy.write_fields.includes(k)),
  );
  const [field, setField] = useState(fields[0]?.[0] || '');
  const schema = model.schema.properties?.[field];
  const options = schema?.enum ?? (schema?.type === 'boolean' ? [true, false] : undefined);
  const [key] = useState(() => crypto.randomUUID());
  // A corrected patch is a new proposal. Only retry identical bodies with the same key.
  const proposalKey = useRef({ body: '', key: crypto.randomUUID() });
  async function apply(form: FormData) {
    setBusy(true);
    setError('');
    try {
      if (action === 'edit' || action === 'duplicate') {
        const raw = String(form.get('value'));
        const value = options
          ? options[Number(raw)]
          : schema?.type === 'string'
            ? raw
            : Number(raw);
        const operations = rows.map((i, index) =>
          action === 'duplicate'
            ? {
                action: 'entry.create',
                entry: 'copy-' + key + '-' + index,
                model: model.id,
                data: i.data,
              }
            : {
                action: 'entry.patch',
                entry: i.id,
                expected_revision: i.revision,
                operations: [{ op: 'set', path: fieldSource(i.id, field).field, value }],
              },
        );
        const description = String(form.get('note') || '');
        const body = JSON.stringify({ operations, description });
        if (proposalKey.current.body !== body)
          proposalKey.current = { body, key: crypto.randomUUID() };
        const proposal = await post(
          client,
          'changesets',
          {
            operations,
            description: description || null,
            title: verbs[action] + ' · ' + rows.length,
          },
          'post',
          proposalKey.current.key,
        );
        if (form.get('review')) {
          done('Proposal sent to Reviews. Drafts are unchanged.');
          return;
        }
        await post(client, 'changesets/' + proposal.id + '/commit');
      } else {
        await post(
          client,
          'bulk/' + action,
          {
            entries: rows.map(i => ({
              entry: i.id,
              ...(action === 'unpublish'
                ? { expected_published_revision: i.published_revision }
                : { expected_revision: i.revision }),
            })),
          },
          'post',
          key,
        );
      }
      done(
        verbs[action] +
          ' completed for ' +
          rows.length +
          (rows.length === 1 ? ' entry.' : ' entries.'),
      );
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal title={verbs[action] + ' · ' + rows.length} close={close} busy={busy}>
      <form
        onSubmit={e => {
          e.preventDefault();
          void apply(new FormData(e.currentTarget));
        }}
      >
        <p>{notes[action]}</p>
        {action === 'edit' &&
          (schema ? (
            <>
              <label>
                Field
                <select value={field} onChange={e => setField(e.target.value)}>
                  {fields.map(([k, s]) => (
                    <option value={k} key={k}>
                      {s.title || label(k)}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                New value
                {options ? (
                  <select key={field} required name="value" defaultValue="">
                    <option value="">Choose…</option>
                    {options.map((value, i) => (
                      <option key={i} value={i}>
                        {String(value)}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    key={field}
                    name="value"
                    type={schema.type === 'string' ? 'text' : 'number'}
                    step={schema.type === 'integer' ? 1 : 'any'}
                    required
                    maxLength={schema.maxLength}
                    minLength={schema.minLength}
                    min={schema.minimum}
                    max={schema.maximum}
                  />
                )}
              </label>
            </>
          ) : (
            <p>No editable scalar fields.</p>
          ))}
        {action === 'edit' && (
          <>
            <label>
              Review note
              <textarea maxLength={2000} name="note" />
            </label>
            <label className="commands">
              <input type="checkbox" style={{ width: 16 }} name="review" />
              Send for review before editing drafts
            </label>
          </>
        )}
        <ul>
          {rows.map(i => (
            <li key={i.id}>
              {headline(model, i)}
              <small>{action === 'edit' ? String(i.data[field] ?? '—') : statuses[i.status]}</small>
            </li>
          ))}
        </ul>
        {error && <p role="alert">{error}</p>}
        <div className="dialogActions">
          <button type="button" onClick={close}>
            Cancel
          </button>
          <button className="primary" disabled={action === 'edit' && !schema}>
            {verbs[action]} {rows.length}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function Explorer(props: Props) {
  const { model, items, demo, archive, create, select, can, more, busy, done, stage } = props;
  const [query, search] = useState(''),
    [status, filter] = useState(''),
    [sort, order] = useState('default'),
    [ids, check] = useState<string[]>([]);
  const storageKey = JSON.stringify([
    'studio.views',
    props.client.baseUrl.href,
    props.actor.id,
    model.id,
    archive,
  ]);
  type Saved = {
    name: string;
    query: string;
    status: string;
    sort: string;
    column: string;
    field: string;
    contains: string;
    grid: boolean;
  };
  const [field, by] = useState(''),
    [contains, match] = useState(''),
    [column, show] = useState(''),
    [grid, layout] = useState(false);
  const [views, remember] = useState<Saved[]>(() => {
    try {
      return JSON.parse(localStorage.getItem(storageKey) || '[]');
    } catch {
      return [];
    }
  });
  const fields = Object.keys(model.schema.properties || {});
  function saveViews(next: Saved[]) {
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
      remember(next);
    } catch {
      alert('Browser storage unavailable.');
    }
  }
  const [action, ask] = useState<Action>();
  const all = useRef<HTMLInputElement>(null);
  const matches = items.filter(
    i =>
      (!field ||
        String(i.data[field] ?? '')
          .toLowerCase()
          .includes(contains.toLowerCase())) &&
      (headline(model, i) + ' ' + i.id).toLowerCase().includes(query.trim().toLowerCase()),
  );
  const rows = matches.filter(i => !status || i.status === status);
  if (sort === 'title') rows.sort((a, b) => headline(model, a).localeCompare(headline(model, b)));
  if (sort === 'recent')
    rows.sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)));
  const picked = rows.filter(i => ids.includes(i.id));
  const drafts = picked.filter(i => i.published_revision === null);
  const live = picked.filter(i => i.published_revision !== null);
  const changed = picked.filter(i => i.status !== 'published');
  useEffect(() => {
    if (all.current) all.current.indeterminate = !!picked.length && picked.length < rows.length;
  }, [picked.length, rows.length]);
  const writer = can('content:write'),
    publisher = can('content:publish');
  const doneBatch = (msg: string) => {
    ask(undefined);
    check([]);
    done(msg);
  };
  function download() {
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(picked, null, 2)], { type: 'application/json' }),
    );
    const a = document.createElement('a');
    a.href = url;
    a.download = model.id + '-entries.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  const eligible = action === 'unpublish' ? live : action === 'archive' ? drafts : picked;
  return (
    <>
      <div className="heading">
        <h1>{archive ? 'Archive' : model.title || model.id}</h1>
        {archive ? (
          <select
            aria-label="Archived collection"
            value={model.id}
            onChange={e => props.changeModel(props.models.find(m => m.id === e.target.value)!)}
          >
            {props.models.map(m => (
              <option key={m.id} value={m.id}>
                {m.title || m.id}
              </option>
            ))}
          </select>
        ) : (
          create && (
            <button className="primary" onClick={create}>
              <Plus />
              New entry
            </button>
          )
        )}
      </div>
      {!archive && (
        <div className="tabs">
          {['', 'published', 'draft', 'draft_changes'].map(s => (
            <button
              key={s}
              aria-pressed={s === status}
              className={s === status ? 'active' : ''}
              onClick={() => {
                filter(s);
                check([]);
              }}
            >
              {s === 'draft' ? 'Drafts' : s === 'draft_changes' ? 'Changes' : statuses[s] || 'All'}{' '}
              <span>{s ? matches.filter(i => i.status === s).length : matches.length}</span>
            </button>
          ))}
        </div>
      )}
      <div className="tools">
        <div className="search">
          <Search />
          <input
            aria-label="Search entries"
            placeholder={more ? 'Search loaded entries' : 'Search title or ID'}
            value={query}
            onChange={e => {
              search(e.target.value);
              check([]);
            }}
          />
        </div>
        <div className="sort">
          <ArrowUpDown />
          <select aria-label="Sort entries" value={sort} onChange={e => order(e.target.value)}>
            <option value="default">Entry ID</option>
            <option value="recent">Last updated</option>
            <option value="title">Title A–Z</option>
          </select>
        </div>
      </div>
      <div className="views">
        <details>
          <summary>View options</summary>
          <div className="commands">
            <select
              aria-label="Filter field"
              value={field}
              onChange={e => {
                by(e.target.value);
                check([]);
              }}
            >
              <option value="">All fields</option>
              {fields.map(k => (
                <option key={k}>{k}</option>
              ))}
            </select>
            {field && (
              <input
                aria-label="Contains"
                value={contains}
                placeholder="Contains"
                onChange={e => {
                  match(e.target.value);
                  check([]);
                }}
              />
            )}
            <select aria-label="Display column" value={column} onChange={e => show(e.target.value)}>
              <option value="">Last updated</option>
              {fields.map(k => (
                <option key={k}>{k}</option>
              ))}
            </select>
            <button
              onClick={() => {
                const name = prompt('Save view on this browser as')?.trim();
                if (name)
                  saveViews([
                    ...views.filter(v => v.name !== name),
                    { name, query, status, sort, column, field, contains, grid },
                  ]);
              }}
            >
              Save view
            </button>
          </div>
        </details>
        <button onClick={() => layout(!grid)}>{grid ? 'Table view' : 'Grid view'}</button>
        {views.map(v => (
          <div className="commands" key={v.name}>
            <button
              onClick={() => {
                search(v.query);
                filter(v.status);
                order(v.sort);
                show(v.column);
                by(v.field);
                match(v.contains);
                layout(v.grid);
                check([]);
              }}
            >
              {v.name}
            </button>
            <button
              className="icon"
              aria-label={'Remove ' + v.name}
              onClick={() => saveViews(views.filter(x => x !== v))}
            >
              <X />
            </button>
          </div>
        ))}
      </div>
      {more && (
        <small>Filters and counts cover {items.length} loaded entries. Load more below.</small>
      )}
      <div className={grid ? 'gridbox cards' : 'gridbox'}>
        <table>
          <thead>
            <tr>
              <th>
                <input
                  type="checkbox"
                  ref={all}
                  aria-label="Select up to 50 visible entries"
                  disabled={!rows.length}
                  checked={!!rows.length && picked.length === Math.min(rows.length, 50)}
                  onChange={e => check(e.target.checked ? rows.slice(0, 50).map(i => i.id) : [])}
                />
              </th>
              <th>Title</th>
              <th>Status</th>
              <th>{column ? label(column) : 'Last updated'}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map(i => {
              const checked = ids.includes(i.id);
              return (
                <tr
                  key={i.id}
                  className={checked ? 'picked' : ''}
                  onClick={() => {
                    if (archive)
                      check(
                        checked
                          ? ids.filter(id => id !== i.id)
                          : ids.length < 50
                            ? [...ids, i.id]
                            : ids,
                      );
                    else select(i);
                  }}
                >
                  <td onClick={e => e.stopPropagation()}>
                    <input
                      type="checkbox"
                      aria-label={'Select ' + headline(model, i)}
                      disabled={!checked && ids.length >= 50}
                      checked={checked}
                      onChange={() =>
                        check(checked ? ids.filter(id => id !== i.id) : [...ids, i.id])
                      }
                    />
                  </td>
                  <td>
                    <button className="entryName">
                      <span className="thumb">
                        {demo && i.data.cover ? (
                          <Landscape small cover={String(i.data.cover)} />
                        ) : (
                          <FileText />
                        )}
                      </span>
                      <span>
                        {headline(model, i)}
                        <small>{i.id}</small>
                      </span>
                    </button>
                  </td>
                  <td>
                    <span className={'badge ' + i.status}>
                      <i className={i.status} />
                      {i.status === 'draft_changes' ? 'Changes' : statuses[i.status]}
                    </span>
                  </td>
                  <td>
                    {column
                      ? String(i.data[column] ?? '—')
                      : i.updated_at && dateLabel(i.updated_at)}
                  </td>
                  <td>{!archive && <ChevronRight />}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {!rows.length && (
        <p className="empty">
          {busy ? 'Loading…' : archive ? 'No matching archived entries.' : 'No matching entries.'}
        </p>
      )}
      <div className="count">
        <small>
          {rows.length} {rows.length === 1 ? 'entry' : 'entries'} · Select up to 50
        </small>
        {more && (
          <button disabled={busy} onClick={more}>
            Load more
          </button>
        )}
      </div>
      {!!picked.length && (
        <div className="bulk" role="region" aria-label="Bulk actions">
          <b>{picked.length} selected</b>
          {!archive && writer && (
            <>
              {publisher && (
                <button disabled={!changed.length} onClick={() => stage(changed, 'publish')}>
                  <Upload />
                  Publish {changed.length}
                </button>
              )}
              <button onClick={() => stage(picked, 'stage')}>
                <PackagePlus />
                Stage release
              </button>
              {publisher && (
                <button disabled={!changed.length} onClick={() => stage(changed, 'schedule')}>
                  <CalendarClock />
                  Schedule
                </button>
              )}
              <button onClick={() => ask('edit')}>
                <PenLine />
                Edit
              </button>
              {model.kind !== 'singleton' && (
                <button onClick={() => ask('duplicate')}>
                  <Copy />
                  Duplicate
                </button>
              )}
              <button disabled={!drafts.length} onClick={() => ask('archive')}>
                <Archive />
                Archive {drafts.length}
              </button>
            </>
          )}
          {!archive && publisher && (
            <button disabled={!live.length} onClick={() => ask('unpublish')}>
              Unpublish {live.length}
            </button>
          )}
          {archive && writer && <button onClick={() => ask('unarchive')}>Restore</button>}
          <button onClick={download}>
            <Download />
            Export
          </button>
          <button aria-label="Clear selection" onClick={() => check([])}>
            <X />
          </button>
        </div>
      )}
      {action && (
        <Batch
          {...props}
          action={action}
          rows={eligible}
          close={() => ask(undefined)}
          done={doneBatch}
        />
      )}
    </>
  );
}
