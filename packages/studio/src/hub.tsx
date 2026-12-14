import { AssignedDiscussions } from './discussion';
import { useState, useEffect, useRef } from 'react';
import {
  ClipboardCheck,
  Languages,
  House,
  CalendarDays,
  PackageOpen,
  Images,
  Boxes,
  Settings2,
  FileText,
  Search,
  ChevronRight,
  ChevronLeft,
  Plus,
  Archive,
  PanelTop,
  Menu,
} from 'lucide-react';
import type { SupaCMS } from '@supacms/client';
import { type Item, type Model, headline, statuses, errorText } from './types';
import { Modal, type Access } from './releases';
import { Landscape } from './landscape';

export const pages = {
  home: ['Home', House],
  content: ['Content', FileText],
  media: ['Media', Images],
  navigation: ['Navigation', Menu],
  visual: ['Visual editor', PanelTop],
  languages: ['Languages', Languages],
  reviews: ['Reviews', ClipboardCheck],
  calendar: ['Calendar', CalendarDays],
  releases: ['Releases', PackageOpen],
  archives: ['Archive', Archive],
  models: ['Content models', Boxes],
  settings: ['Settings', Settings2],
} as const;
export type View = keyof typeof pages;
export type Hub = Access & {
  models: Model[];
  demo: boolean;
  go: (v: View, id?: string) => void;
  browse: (m: Model) => void;
  openEntry: (id: string, discussion?: string) => void;
  create?: () => void;
};
export function usePage<T>(client: SupaCMS, path: string, query: Record<string, string> = {}) {
  const [rows, set] = useState<T[]>([]),
    [after, next] = useState<string>(),
    [more, cursor] = useState<string>(),
    [error, fail] = useState(''),
    [busy, wait] = useState(true);
  const key = JSON.stringify(query);
  useEffect(() => {
    const ac = new AbortController();
    wait(true);
    fail('');
    client
      .raw('get', path, { query: { ...query, limit: 100, after }, signal: ac.signal })
      .then(p => {
        if (!ac.signal.aborted) {
          set(old => (after ? [...old, ...p.items] : p.items));
          cursor(p.next_cursor);
        }
      })
      .catch(e => {
        if (!ac.signal.aborted) fail(errorText(e));
      })
      .finally(() => {
        if (!ac.signal.aborted) wait(false);
      });
    return () => ac.abort();
  }, [client, path, key, after]);
  return {
    rows,
    busy,
    more,
    tail: error ? (
      <p role="alert">{error}</p>
    ) : busy ? (
      <p>Loading…</p>
    ) : more ? (
      <button type="button" onClick={() => next(more)}>
        Load more
      </button>
    ) : null,
  };
}
type Release = {
  id: string;
  title: string;
  state: string;
  schedule_status?: string;
  scheduled_for?: string;
  entry_count: number;
};
function when(s: string) {
  return new Date(s).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}
export function Home({ hub: h, visual = false }: { hub: Hub; visual?: boolean }) {
  const feed = usePage<Item>(h.client, '/v1/entries', { sort: 'updated_at' });
  const releases = usePage<Release>(h.client, '/v1/releases', { state: 'staged' });
  const proposals = usePage<{ id: string; title: string; actor: string }>(
    h.client,
    '/v1/changesets',
    { state: 'proposed' },
  );
  const [status, choose] = useState('');
  const queue = releases.rows
    .filter(r => r.state === 'staged')
    .sort((a, b) => (a.scheduled_for || 'z').localeCompare(b.scheduled_for || 'z'));
  const entries = feed.rows.filter(e => !status || status === e.status);
  return (
    <>
      <div className="heading">
        <h1>{visual ? 'Visual editor' : 'Workspace overview'}</h1>
        {h.create && (
          <button className="primary" onClick={h.create}>
            <Plus />
            New entry
          </button>
        )}
      </div>
      {visual && (
        <p>
          Open an entry to edit its preview. Choose a connected site in the editor for live
          inspection.
        </p>
      )}
      <div className="overview">
        <section>
          <div className="feedTabs">
            {['', 'draft', 'draft_changes', 'published'].map(s => (
              <button key={s} aria-pressed={s === status} onClick={() => choose(s)}>
                {s === 'draft_changes'
                  ? 'Changes'
                  : s === 'draft'
                    ? 'Drafts'
                    : statuses[s] || 'Recent'}{' '}
                <small>{feed.rows.filter(e => !s || e.status === s).length}</small>
              </button>
            ))}
          </div>
          {feed.more && <small>Counts cover loaded entries</small>}
          {entries.map(e => {
            const m = h.models.find(x => x.id === e.model);
            return (
              m && (
                <button className="feedRow" key={e.id} onClick={() => h.openEntry(e.id)}>
                  <span className="print">
                    {h.demo && e.data.cover ? (
                      <Landscape small cover={String(e.data.cover)} />
                    ) : (
                      <FileText />
                    )}
                  </span>
                  <span>
                    <b>{headline(m, e)}</b>
                    <small>
                      {m.title || m.id} · {e.updated_at && when(e.updated_at)}
                    </small>
                  </span>
                  <span className={'badge ' + e.status}>
                    <i className={e.status} />
                    {e.status === 'draft_changes' ? 'Changes' : statuses[e.status]}
                  </span>
                </button>
              )
            );
          })}
          {feed.tail || (!entries.length && <p>No matching entries.</p>)}
        </section>
        <section className="queue">
          <h2>Publishing queue</h2>
          {queue.map(r => (
            <button key={r.id} onClick={() => h.go('releases', r.id)}>
              <CalendarDays />
              <span>
                {r.title || r.id}
                <small>
                  {r.schedule_status === 'scheduled' && r.scheduled_for
                    ? when(r.scheduled_for)
                    : r.schedule_status === 'failed'
                      ? 'Schedule failed'
                      : 'Staged'}{' '}
                  · {r.entry_count} entries
                </small>
              </span>
            </button>
          ))}
          {releases.tail ||
            (!queue.length && (
              <p>No releases waiting. Select entries in a collection to stage a release.</p>
            ))}
          <button onClick={() => h.go('calendar')}>
            Open calendar <ChevronRight />
          </button>
          {(!h.actor.policy?.read_fields || h.can('admin')) && (
            <AssignedDiscussions client={h.client} openEntry={h.openEntry} />
          )}
          <h2>Awaiting review</h2>
          {proposals.rows.map(p => (
            <button key={p.id} onClick={() => h.go('reviews')}>
              <ClipboardCheck />
              <span>
                {p.title || p.id}
                <small>{p.actor}</small>
              </span>
            </button>
          ))}
          {proposals.tail || (!proposals.rows.length && <p>No pending proposals.</p>)}
          <button onClick={() => h.go('reviews')}>
            All reviews <ChevronRight />
          </button>
        </section>
      </div>
    </>
  );
}
export function Palette({ hub: h, close, views }: { hub: Hub; close: () => void; views: View[] }) {
  const feed = usePage<Item>(h.client, '/v1/entries', { sort: 'updated_at' });
  const [q, search] = useState(''),
    [index, point] = useState(0);
  const results = useRef<HTMLDivElement>(null);
  const commands: [string, string, () => void][] = [];
  if (h.create) commands.push(['New entry', 'Create', h.create]);
  for (const v of views) commands.push([pages[v][0], 'Go to', () => h.go(v)]);
  for (const m of h.models) commands.push([m.title || m.id, 'Collection', () => h.browse(m)]);
  for (const e of feed.rows) {
    const m = h.models.find(m => m.id === e.model);
    if (m) commands.push([headline(m, e), m.title || m.id, () => h.openEntry(e.id)]);
  }
  const list = commands.filter(([a, b]) =>
    (a + ' ' + b).toLowerCase().includes(q.toLowerCase().trim()),
  );
  function run(i: number) {
    if (list[i]) {
      close();
      list[i][2]();
    }
  }
  useEffect(() => {
    results.current?.children[index]?.scrollIntoView({ block: 'nearest' });
  }, [index]);
  return (
    <Modal title="Quick search" close={close} busy={false}>
      <div className="search">
        <Search />
        <input
          ref={el => {
            if (el) queueMicrotask(() => el.focus());
          }}
          aria-label="Find commands and entries"
          placeholder="Find a command, collection or entry"
          value={q}
          onChange={e => {
            search(e.target.value);
            point(0);
          }}
          onKeyDown={e => {
            if (e.key === 'Enter') {
              e.preventDefault();
              run(index);
            }
            if (list.length && ['ArrowDown', 'ArrowUp'].includes(e.key)) {
              e.preventDefault();
              point((index + list.length + (e.key === 'ArrowDown' ? 1 : -1)) % list.length);
            }
          }}
        />
      </div>
      <div className="results" ref={results}>
        {list.map(([a, b], i) => (
          <button key={i} aria-current={index === i} onClick={() => run(i)}>
            {a}
            <small>{b}</small>
          </button>
        ))}
      </div>
      {feed.tail || (!list.length && <p>No matches.</p>)}
    </Modal>
  );
}
export function Calendar({ hub: h }: { hub: Hub }) {
  const feed = usePage<Release>(h.client, '/v1/releases', { state: 'staged' });
  const expiry = usePage<{ release_id: string; scheduled_for: string }>(
    h.client,
    '/v1/release-expirations',
    { status: 'scheduled' },
  );
  const [date, set] = useState(new Date());
  const y = date.getFullYear(),
    m = date.getMonth(),
    first = new Date(y, m, 1).getDay();
  const scheduled = [
    ...feed.rows
      .filter(r => r.scheduled_for && r.schedule_status === 'scheduled')
      .map(r => ({ id: r.id, title: r.title, scheduled_for: r.scheduled_for!, kind: 'Publish' })),
    ...expiry.rows.map(r => ({
      id: r.release_id,
      title: r.release_id,
      scheduled_for: r.scheduled_for,
      kind: 'Unpublish',
    })),
  ].sort((a, b) => a.scheduled_for!.localeCompare(b.scheduled_for!));
  return (
    <>
      <div className="heading">
        <h1>{date.toLocaleString(undefined, { month: 'long', year: 'numeric' })}</h1>
        <div className="commands">
          <button aria-label="Previous month" onClick={() => set(new Date(y, m - 1, 1))}>
            <ChevronLeft />
          </button>
          <button onClick={() => set(new Date())}>Today</button>
          <button aria-label="Next month" onClick={() => set(new Date(y, m + 1, 1))}>
            <ChevronRight />
          </button>
        </div>
      </div>
      <div className="month">
        {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(d => (
          <b key={d}>{d}</b>
        ))}
        {Array.from({ length: first + new Date(y, m + 1, 0).getDate() }, (_, i) => {
          const day = new Date(y, m, i - first + 1);
          return (
            <div
              key={i}
              className={day.toDateString() === new Date().toDateString() ? 'today' : ''}
            >
              {i >= first && (
                <>
                  {day.getDate()}
                  {scheduled
                    .filter(r => new Date(r.scheduled_for!).toDateString() === day.toDateString())
                    .map(r => (
                      <button key={r.kind + r.id} onClick={() => h.go('releases', r.id)}>
                        {r.kind} · {r.title || r.id}
                      </button>
                    ))}
                </>
              )}
            </div>
          );
        })}
      </div>
      <h2>Scheduled releases</h2>
      {scheduled.map(r => (
        <button key={r.kind + r.id} className="feedRow" onClick={() => h.go('releases', r.id)}>
          {when(r.scheduled_for!)} · {r.kind} · {r.title || r.id}
        </button>
      ))}
      {expiry.tail}
      {feed.tail || (!scheduled.length && <p>No scheduled releases.</p>)}
    </>
  );
}
