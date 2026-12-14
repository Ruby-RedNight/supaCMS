import { createContext, useContext, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { FileText, Search, ArrowRight } from 'lucide-react';
import { siteHref, type Entry, type SupaCMS } from '@supacms/client';
import { Modal } from './releases';
import { errorText, type Model, type Schema, text } from './types';

export const LinkContext = createContext<{ prettyPaths?: boolean; demo: boolean; models: Model[] }>(
  {
    demo: false,
    models: [],
  },
);
export function isDestination(s?: Schema) {
  return s?.format === 'uri-reference' || s?.['x-cms-ui']?.widget === 'destination';
}
function title(entry: Entry, models: Model[]) {
  const field = models.find(m => m.id === entry.model)?.ui.title_field;
  return text((field && entry.data[field]) || entry.data.title || entry.data.name || entry.id);
}
type Choice = { entry: Entry; path: string; name: string; model: string };
function ChoosePage({
  client,
  select,
  linked,
  close,
}: {
  client: SupaCMS;
  select: (v: Choice) => void;
  linked: boolean;
  close: () => void;
}) {
  const { models, demo, prettyPaths } = useContext(LinkContext);
  const [query, search] = useState(''),
    [filter, choose] = useState('');
  const [entries, set] = useState<Entry[]>([]),
    [cursor, next] = useState<string>(),
    [more, setMore] = useState<string>(),
    [busy, wait] = useState(true),
    [error, fail] = useState('');
  const options = entries.flatMap(entry => {
    const path = siteHref(entry.url);
    if (!path || (!linked && path.length > 500)) return [];
    const model = models.find(m => m.id === entry.model)?.title || entry.model;
    return [{ entry, path, name: title(entry, models), model }];
  });
  useEffect(() => {
    const controller = new AbortController();
    wait(true);
    client
      .raw('get', '/v1/content', {
        token: null,
        query: { limit: 100, after: cursor },
        signal: controller.signal,
      })
      .then(page => {
        if (controller.signal.aborted) return;
        set(old => (cursor ? [...old, ...page.items] : page.items));
        setMore(page.next_cursor);
      })
      .catch(e => {
        if (!controller.signal.aborted) fail(errorText(e));
      })
      .finally(() => {
        if (!controller.signal.aborted) wait(false);
      });
    return () => controller.abort();
  }, [client, cursor]);
  useEffect(() => {
    if (!busy && !error && !options.length && more && more !== cursor) next(more);
  }, [busy, error, options.length, more, cursor]);
  const matches = options.filter(
    o =>
      (!filter || filter === o.entry.model) &&
      [o.name, o.model, o.path, o.entry.id]
        .join(' ')
        .toLowerCase()
        .includes(query.toLowerCase().trim()),
  );
  function emptyMessage() {
    if (options.length) return 'No matching destinations on the loaded pages.';
    if (!entries.length) return 'No published pages yet. Publish a page to link it here.';
    if (demo && !prettyPaths && entries.every(entry => !entry.url))
      return 'This older demo has published entries but no public URLs. Open the current Studio demo to choose a page. Keep this tab open if you have unsaved changes.';
    return 'Published entries are available, but none have a usable public URL for this field.';
  }
  return createPortal(
    <Modal title="Choose a destination" busy={false} close={close}>
      <div
        className="pagePicker"
        onKeyDown={e => {
          if (e.key === 'Enter' && e.target instanceof HTMLInputElement) {
            e.preventDefault();
            if (matches.length === 1) select(matches[0]);
          }
        }}
      >
        <div className="pageSearch">
          <Search size={17} />
          <input
            type="search"
            autoFocus
            aria-label="Search published pages"
            placeholder="Search by title, path or ID"
            value={query}
            onChange={e => search(e.target.value)}
          />
        </div>
        <select aria-label="Filter by model" value={filter} onChange={e => choose(e.target.value)}>
          <option value="">All content types</option>
          {[...new Map(options.map(o => [o.entry.model, o.model])).entries()].map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
        <small>
          {linked
            ? 'The link follows this entry when its address changes.'
            : 'This field stores the current URL. Update the block schema to track entries by ID.'}
        </small>
        <div className="pageResults">
          {matches.map(o => (
            <button className="feedRow" key={o.entry.id} type="button" onClick={() => select(o)}>
              <FileText size={18} />
              <span>
                <b>{o.name}</b>
                <small>
                  {o.model} · {o.path}
                </small>
              </span>
              <ArrowRight size={15} />
            </button>
          ))}
          {error ? (
            <p role="alert">{error}</p>
          ) : busy ? (
            <p>Loading…</p>
          ) : (
            <>
              {!matches.length && <p role="status">{emptyMessage()}</p>}
              {more && (
                <button type="button" onClick={() => next(more)}>
                  Load more
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </Modal>,
    document.body,
  );
}
export function Destination({
  client,
  schema,
  id,
  value,
  change,
  disabled,
  required,
  name,
}: {
  client: SupaCMS;
  schema: Schema;
  id: string;
  value: unknown;
  change: (v: unknown, label?: string) => void;
  disabled: boolean;
  required: boolean;
  name: string;
}) {
  const { models } = useContext(LinkContext);
  const [open, toggle] = useState(false);
  const [selected, set] = useState<Entry>();
  const [missing, unavailable] = useState<string>();
  const linked = schema['x-cms-ui']?.widget === 'destination';
  const internal =
    linked &&
    value &&
    typeof value === 'object' &&
    'entry' in value &&
    typeof value.entry === 'string'
      ? value.entry
      : undefined;
  const fragment =
    value && typeof value === 'object' && 'fragment' in value ? text(value.fragment) : '';
  const path = selected && selected.id === internal ? siteHref(selected.url) : undefined;
  const href = path && fragment ? path.split('#')[0] + '#' + encodeURIComponent(fragment) : path;
  useEffect(() => {
    if (!internal || selected?.id === internal) return;
    const ac = new AbortController();
    client
      .content()
      .get(internal, { signal: ac.signal })
      .then(entry => {
        if (!ac.signal.aborted) set(entry);
      })
      .catch(() => {
        if (!ac.signal.aborted) unavailable(internal);
      });
    return () => ac.abort();
  }, [client, internal, selected?.id]);
  return (
    <div className="destinationControl">
      <button type="button" disabled={disabled} className="choosePage" onClick={() => toggle(true)}>
        {internal ? 'Change page' : 'Choose page'}
      </button>
      {internal ? (
        <>
          <div className="chosenPage">
            <button
              disabled={disabled}
              type="button"
              id={id}
              onClick={() => toggle(true)}
              title={href || internal}
            >
              <FileText size={15} />
              <span>{selected?.id === internal ? title(selected, models) : internal}</span>
            </button>
            <button disabled={disabled} type="button" onClick={() => change(href ?? '')}>
              Use URL
            </button>
          </div>
          {missing === internal && selected?.id !== internal && (
            <small role="alert">This entry is unavailable. Choose another page or use a URL.</small>
          )}
          {href ? (
            <small className="destinationPath">{href}</small>
          ) : selected?.id === internal ? (
            <small role="alert">
              This entry has no public URL. Choose another page or use a URL.
            </small>
          ) : null}
        </>
      ) : (
        <input
          disabled={disabled}
          id={id}
          aria-label={name}
          type="text"
          inputMode="url"
          spellCheck={false}
          required={required}
          placeholder="Paste a URL or choose a page"
          value={text(value)}
          maxLength={schema.maxLength ?? 500}
          minLength={schema.minLength ?? 1}
          onChange={e => change(e.target.value)}
        />
      )}
      {open && (
        <ChoosePage
          client={client}
          close={() => toggle(false)}
          linked={linked}
          select={({ entry, path, name }) => {
            set(entry);
            change(linked ? { _type: 'link', kind: 'internal', entry: entry.id } : path, name);
            toggle(false);
          }}
        />
      )}
    </div>
  );
}

export function editUrl(id: string, pretty?: boolean, proposal?: string) {
  if (!pretty)
    return '/?' + new URLSearchParams({ 'demo-site': id, ...(proposal ? { proposal } : {}) });
  return (
    (proposal ? '/_review/' + encodeURIComponent(proposal) : '/_edit') +
    '/' +
    encodeURIComponent(id)
  );
}
