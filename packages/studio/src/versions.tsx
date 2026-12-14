import { useEffect, useState } from 'react';
import { ArrowLeftRight, GitCompareArrows, RotateCcw } from 'lucide-react';
import type { SupaCMS } from '@supacms/client';
import { dateLabel } from './releases';
import { type Item, type Data, label, errorText } from './types';
import './versions.css';

type Props = {
  tab: string;
  item: Item;
  client: SupaCMS;
  restore?: (revision: number) => void;
  disabled: boolean;
};

function record(value: unknown): value is Data {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function equal(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b))
    return a.length === b.length && a.every((v, i) => equal(v, b[i]));
  if (record(a) && record(b)) {
    const keys = Object.keys(a);
    return (
      keys.length === Object.keys(b).length &&
      keys.every(k => Object.hasOwn(b, k) && equal(a[k], b[k]))
    );
  }
  return false;
}

function Value({ value }: { value: unknown }) {
  if (value === undefined) return <small>Not set</small>;
  if (value === null) return <small>Null</small>;
  if (value === '') return <small>Empty text</small>;
  if (Array.isArray(value)) {
    if (!value.length) return <small>Empty list</small>;
    return (
      <div className="revisionList">
        {value.map((v, i) => (
          <div key={i}>
            <Value value={v} />
          </div>
        ))}
      </div>
    );
  }
  if (!record(value)) return <span>{String(value)}</span>;
  if (value._type === 'block' && Array.isArray(value.children)) {
    const style =
      ['normal', 'h1', 'h2', 'h3', 'blockquote'].find(s => s === value.style) || 'normal';
    return (
      <div className={'paragraph ' + style}>
        {value.children.map((child, i) => {
          if (!record(child) || typeof child.text !== 'string')
            return <Value key={i} value={child} />;
          const marks = Array.isArray(child.marks)
            ? child.marks.filter(mark =>
                ['strong', 'em', 'code', 'underline', 'strike-through'].includes(mark),
              )
            : [];
          return (
            <span key={i} className={marks.join(' ')}>
              {child.text}
            </span>
          );
        })}
        {Array.isArray(value.markDefs) && value.markDefs.length > 0 && (
          <Value value={value.markDefs} />
        )}
      </div>
    );
  }
  const fields = Object.entries(value).filter(([key]) => key !== '_key');
  if (!fields.length) return <small>Empty object</small>;
  return (
    <dl className="revisionObject">
      {fields.map(([name, v]) => (
        <div key={name}>
          <dt>{label(name)}</dt>
          <dd>
            <Value value={v} />
          </dd>
        </div>
      ))}
    </dl>
  );
}

function status(v: Item, item: Item) {
  if (v.revision === item.published_revision) return 'Published';
  if (v.revision === item.revision) return 'Saved draft';
  return 'Previous';
}

function Details({ version: v }: { version?: Item }) {
  if (!v) return <small>No published version</small>;
  return (
    <small>
      {v.actor}
      {v.revision_created_at && (
        <>
          {' '}
          · <time dateTime={v.revision_created_at}>{dateLabel(v.revision_created_at)}</time>
        </>
      )}
    </small>
  );
}

function Comparison({
  versions,
  item,
  history,
}: {
  versions: Item[];
  item: Item;
  history: boolean;
}) {
  const [from, left] = useState(
    history
      ? (versions.find(v => v.revision < item.revision)?.revision ?? 0)
      : (item.published_revision ?? 0),
  );
  const [to, right] = useState(item.revision);
  const [all, show] = useState(false);
  const before = versions.find(v => v.revision === from),
    after = versions.find(v => v.revision === to);
  const a = before?.data ?? {},
    b = after?.data ?? {};
  const fields = [...new Set([...Object.keys(a), ...Object.keys(b)])];
  const changed = fields.filter(
    k => !equal(Object.hasOwn(a, k) ? a[k] : undefined, Object.hasOwn(b, k) ? b[k] : undefined),
  );
  function chooser(title: string, value: number, set: (n: number) => void, version?: Item) {
    return (
      <div>
        <label>
          {title}
          <select value={value} onChange={e => set(Number(e.target.value))}>
            <option value={0}>No baseline</option>
            {versions.map(v => (
              <option key={v.revision} value={v.revision}>
                Revision {v.revision}
                {status(v, item) !== 'Previous' ? ' · ' + status(v, item) : ''}
              </option>
            ))}
          </select>
        </label>
        <Details version={version} />
      </div>
    );
  }
  return (
    <section aria-label="Revision comparison" className="revisionCompare">
      <div className="revisionSelectors">
        {chooser('From revision', from, left, before)}
        <button
          type="button"
          className="icon"
          aria-label="Swap revisions"
          onClick={() => {
            left(to);
            right(from);
          }}
        >
          <ArrowLeftRight />
        </button>
        {chooser('To revision', to, right, after)}
      </div>
      <div className="revisionTools">
        <b>
          {changed.length === 0
            ? 'No saved differences.'
            : changed.length + ' ' + (changed.length === 1 ? 'field changed' : 'fields changed')}
        </b>
        <label>
          <input type="checkbox" checked={all} onChange={e => show(e.target.checked)} />
          Show unchanged
        </label>
      </div>
      {(all ? fields : changed).map(k => {
        const differs = changed.includes(k);
        const A = differs ? 'del' : 'div',
          B = differs ? 'ins' : 'div';
        const present = Object.hasOwn(a, k),
          exists = Object.hasOwn(b, k);
        return (
          <div className="revisionField" key={k}>
            <b>{label(k)}</b>{' '}
            <small>{!differs ? 'Unchanged' : !present ? 'Added' : !exists ? 'Removed' : ''}</small>
            <div className="revisionPair">
              <A>
                <Value value={present ? a[k] : undefined} />
              </A>
              <B>
                <Value value={exists ? b[k] : undefined} />
              </B>
            </div>
          </div>
        );
      })}
    </section>
  );
}

export function Versions({ tab, item, client, restore, disabled }: Props) {
  const history = tab === 'History';
  const [compare, toggle] = useState(!history);
  const [versions, setVersions] = useState<Item[]>([]);
  const [before, setBefore] = useState<number>();
  const [more, setMore] = useState<number>();
  const [error, fail] = useState('');
  const [busy, wait] = useState(true);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    const ac = new AbortController();
    const options = { path: { id: item.id }, signal: ac.signal };
    async function load() {
      wait(true);
      fail('');
      const page = await client.raw('get', '/v1/entries/{id}/history', {
        ...options,
        query: { before, limit: 10 },
      });
      const rows: Item[] = page.items;
      // The live revision may be much older than the most recent page.
      if (
        before === undefined &&
        item.published_revision &&
        !rows.some(v => v.revision === item.published_revision)
      ) {
        const live = await client.raw('get', '/v1/entries/{id}/history', {
          ...options,
          query: { before: item.published_revision + 1, limit: 1 },
        });
        rows.push(...live.items);
      }
      if (ac.signal.aborted) return;
      setVersions(old => {
        const byRevision = new Map([...old, ...rows].map(v => [v.revision, v]));
        if (!byRevision.has(item.revision)) byRevision.set(item.revision, item);
        return [...byRevision.values()].sort((a, b) => b.revision - a.revision);
      });
      setMore(page.next_cursor);
    }
    void load()
      .catch(e => {
        if (!ac.signal.aborted) fail(errorText(e));
      })
      .finally(() => {
        if (!ac.signal.aborted) wait(false);
      });
    return () => ac.abort();
  }, [client, item, before, attempt]);
  return (
    <section className="revisionPanel">
      {history && (
        <div className="revisionTools">
          <b>Saved revisions</b>
          <button
            type="button"
            aria-expanded={compare}
            disabled={versions.length < 2}
            onClick={() => toggle(!compare)}
          >
            <GitCompareArrows />
            {compare ? 'Close comparison' : 'Compare revisions'}
          </button>
        </div>
      )}
      {compare && versions.length > 0 && (
        <Comparison versions={versions} item={item} history={history} />
      )}
      {history &&
        versions.map(v => (
          <details key={v.revision}>
            <summary>
              Revision {v.revision}{' '}
              <span className={v.revision === item.published_revision ? 'liveRevision' : ''}>
                {status(v, item)}
              </span>
              <Details version={v} />
            </summary>
            <div className="revisionSnapshot">
              <Value value={v.data} />
            </div>
            {restore && v.revision !== item.revision && (
              <button type="button" disabled={disabled} onClick={() => restore(v.revision)}>
                <RotateCcw />
                Restore as draft
              </button>
            )}
          </details>
        ))}
      {busy ? (
        <p>Loading revisions…</p>
      ) : error ? (
        <p role="alert">
          {error}
          <button type="button" onClick={() => retry(n => n + 1)}>
            Retry
          </button>
        </p>
      ) : more ? (
        <button type="button" onClick={() => setBefore(more)}>
          Older revisions
        </button>
      ) : null}
    </section>
  );
}
