import { useEffect, useRef, useState, type ReactNode } from 'react';
import { type SupaCMS, CMSApiError } from '@supacms/client';
import { CalendarClock, ChevronRight, PackageOpen, X, Check } from 'lucide-react';
import { type Actor, type Item, type Model, headline, errorText, text } from './types';

export type Access = { client: SupaCMS; can: (scope: string) => boolean; actor: Actor };
export type Intent = 'stage' | 'publish' | 'schedule';
type Release = {
  id: string;
  title: string;
  description?: string;
  state: string;
  entry_count: number;
  schedule_status?: string | null;
  scheduled_for?: string | null;
  created_at: string;
  actor: string;
  entries: { entry: string; revision: number; expected_published_revision: number | null }[];
};
type Plan = {
  version: number;
  status: string;
  scheduled_for: string;
  last_error?: { message: string };
};
type Review = { ready: boolean; blockers: { message: string; code: string }[] };
type Close = { close: () => void; done: (message: string) => void };
export function Modal({
  title,
  close,
  busy,
  children,
}: {
  title: string;
  description?: string;
  close: () => void;
  busy: boolean;
  children: ReactNode;
}) {
  const el = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = el.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={el}
      aria-label={title}
      onCancel={e => {
        e.preventDefault();
        if (!busy) close();
      }}
    >
      <div className="dialogHead">
        <h2>{title}</h2>
        <button type="button" aria-label="Close" className="icon" disabled={busy} onClick={close}>
          <X />
        </button>
      </div>
      <fieldset disabled={busy}>{children}</fieldset>
    </dialog>
  );
}
export function post(
  client: SupaCMS,
  path: string,
  body: unknown = {},
  method = 'post',
  key = crypto.randomUUID(),
) {
  return client.raw(method, '/v1/' + path, { body, idempotencyKey: key });
}
export const dateLabel = (iso: string) =>
  new Date(iso).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
export function Stage(props: Access & Close & { model: Model; items: Item[]; intent: Intent }) {
  const { client, items, model, close, done, intent } = props;
  const [release, setRelease] = useState<Release>(),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const [key] = useState(() => crypto.randomUUID());
  const title =
    items.length === 1
      ? headline(model, items[0])
      : (model.title || model.id) + ' · ' + items.length + ' entries';
  if (release)
    return (
      <ReleaseReview
        {...props}
        id={release.id}
        close={() => done('Release saved. Find it in Releases.')}
      />
    );
  return (
    <Modal title="Stage a release" close={close} busy={busy}>
      <form
        onSubmit={async e => {
          e.preventDefault();
          setBusy(true);
          setError('');
          try {
            const result = await post(
              client,
              'releases',
              {
                title: new FormData(e.currentTarget).get('title'),
                description: new FormData(e.currentTarget).get('notes') || null,
                entries: items.map(i => ({
                  entry: i.id,
                  revision: i.revision,
                  expected_published_revision: i.published_revision,
                })),
              },
              'post',
              key,
            );
            if (intent === 'stage') done('Release staged. Open Releases to review or publish it.');
            else setRelease(result);
          } catch (e) {
            setError(errorText(e));
          } finally {
            setBusy(false);
          }
        }}
      >
        <p>
          Pin {items.length} saved {items.length === 1 ? 'revision' : 'revisions'} together. Later
          edits stay out of this release.
        </p>
        <label>
          Release name
          <input name="title" required maxLength={200} defaultValue={title.slice(0, 200)} />
        </label>
        <label>
          Review notes
          <textarea name="notes" maxLength={2000} />
        </label>
        <ul>
          {items.map(i => (
            <li key={i.id}>
              {headline(model, i)}{' '}
              <small>
                {i.status === 'published'
                  ? 'Already live'
                  : i.published_revision
                    ? 'Update'
                    : 'New'}{' '}
                · v{i.revision}
              </small>
            </li>
          ))}
        </ul>
        {error && <p role="alert">{error}</p>}
        <div className="dialogActions">
          <button type="button" onClick={close}>
            Cancel
          </button>
          <button className="primary">
            {intent === 'stage' ? 'Save release' : 'Stage and review'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
async function optional(client: SupaCMS, path: string) {
  try {
    return await client.raw('get', path);
  } catch (e) {
    if (e instanceof CMSApiError && e.status === 404) return null;
    throw e;
  }
}
function ReleaseReview({
  client,
  can,
  id,
  close,
  done,
  intent,
}: Access & Close & { id: string; intent?: Intent }) {
  const path = 'releases/' + id;
  const [info, setInfo] = useState<{
      release: Release;
      review: Review;
      schedule: Plan | null;
      expiration: Plan | null;
      approval: { actor: string; revoked: boolean } | null;
      targets: string[];
    }>(),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const [when, setWhen] = useState(''),
    [scheduleMode, schedule] = useState(intent === 'schedule'),
    [target, setTarget] = useState('');
  const [preview, setPreview] = useState<Item[]>([]);
  useEffect(() => {
    let active = true;
    const get = (part: string) => client.raw('get', '/v1/' + path + part);
    Promise.all([
      get(''),
      get('/review'),
      optional(client, '/v1/' + path + '/schedule'),
      optional(client, '/v1/' + path + '/approval'),
      optional(client, '/v1/' + path + '/expiration'),
      can('preview:create')
        ? client.raw('get', '/v1/preview-targets')
        : Promise.resolve({ items: [] }),
    ])
      .then(([release, review, schedule, approval, expiration, sites]) => {
        if (!active) return;
        const targets = sites.items.map((t: { id: string }) => t.id);
        setTarget(targets[0] || '');
        setInfo({ release, review, schedule, approval, expiration, targets });
      })
      .catch(e => {
        if (active) setError(errorText(e));
      });
    return () => {
      active = false;
    };
  }, [id]);
  if (!info)
    return (
      <Modal title="Release review" busy={false} close={close}>
        {error || 'Checking publication readiness…'}
      </Modal>
    );
  const { release, review, schedule: plan, expiration, approval, targets } = info;
  const staged = release.state === 'staged',
    planned = plan?.status === 'scheduled';
  async function perform(action: string, message: string, body: unknown = {}, method = 'post') {
    setBusy(true);
    setError('');
    try {
      await post(client, path + '/' + action, body, method);
      done(message);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  async function readVersions() {
    setBusy(true);
    setError('');
    try {
      const rows: Item[] = [];
      for (let index = 0; index < release.entries.length; index += 5) {
        rows.push(
          ...(await Promise.all(
            release.entries.slice(index, index + 5).map(r =>
              client.raw('get', '/v1/entries/{id}/revisions/{revision}', {
                path: { id: r.entry, revision: String(r.revision) },
              }),
            ),
          )),
        );
      }
      setPreview(rows);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  async function launch() {
    const popup = window.open('about:blank', '_blank');
    if (!popup) {
      setError('Allow pop-ups to open a snapshot.');
      return;
    }
    popup.opener = null;
    setBusy(true);
    try {
      const session = await post(client, 'preview-sessions', {
        entry: release.entries[0].entry,
        release: id,
        target,
        mode: 'snapshot',
      });
      popup.location.replace(session.launch_url);
    } catch (e) {
      popup.close();
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal title={release.title || release.id} close={close} busy={busy}>
      <p>
        {staged ? 'Staged' : 'Published'} by {release.actor} · {release.entries.length}{' '}
        {release.entries.length === 1 ? 'entry' : 'entries'}
      </p>
      {staged && review.ready && (
        <div className="notice">
          <Check />
          Ready to publish together
        </div>
      )}
      {staged &&
        review.blockers.map(b => (
          <p key={b.code} role="alert">
            {b.message}
          </p>
        ))}
      {release.description && (
        <p>
          {release.actor} · {release.description}
        </p>
      )}
      {approval && !approval.revoked && <p>Approved by {approval.actor}</p>}
      {plan && (
        <p>
          Schedule {plan.status} · {dateLabel(plan.scheduled_for)} {plan.last_error?.message}
        </p>
      )}
      <ul>
        {release.entries.map((row, i) => (
          <li key={row.entry}>
            {row.entry}
            <small>v{row.revision}</small>
            {preview[i] && <pre>{text(preview[i].data)}</pre>}
          </li>
        ))}
      </ul>
      <div className="commands">
        <button onClick={() => (preview.length ? setPreview([]) : readVersions())}>
          {preview.length ? 'Hide revisions' : 'Preview revisions'}
        </button>
        {!!targets.length && (
          <>
            <select
              aria-label="Preview target"
              value={target}
              onChange={e => setTarget(e.target.value)}
            >
              {targets.map(t => (
                <option key={t}>{t}</option>
              ))}
            </select>
            <button onClick={launch}>Open snapshot</button>
          </>
        )}
        {can('content:approve') && staged && (!approval || approval.revoked) && (
          <button onClick={() => perform('approve', 'Release approved.')}>Approve release</button>
        )}
      </div>
      {can('content:publish') && staged && (
        <>
          {planned && (
            <button
              onClick={() =>
                perform(
                  'schedule',
                  'Schedule cancelled.',
                  { expected_version: plan.version },
                  'delete',
                )
              }
            >
              Cancel schedule
            </button>
          )}
          <div className="dialogActions">
            <button onClick={() => schedule(!scheduleMode)}>
              <CalendarClock />
              {scheduleMode ? 'Hide schedule' : planned ? 'Reschedule' : 'Schedule'}
            </button>
            <button
              className="primary"
              disabled={!review.ready}
              onClick={() => {
                if (!planned || confirm('Publish now instead of the scheduled time?'))
                  void perform('publish', 'Release published.');
              }}
            >
              Publish {release.entries.length} now
            </button>
          </div>
          {scheduleMode && (
            <form
              onSubmit={e => {
                e.preventDefault();
                if (!when || +new Date(when) <= Date.now())
                  return setError('Choose a future time.');
                void perform('schedule', 'Publication scheduled.', {
                  expected_version: plan?.version ?? 0,
                  scheduled_for: new Date(when).toISOString(),
                });
              }}
            >
              <label>
                Publication time · {Intl.DateTimeFormat().resolvedOptions().timeZone}
                <input
                  type="datetime-local"
                  required
                  value={when}
                  onChange={e => setWhen(e.target.value)}
                />
              </label>
              <button className="primary" disabled={!review.ready}>
                Save schedule
              </button>
            </form>
          )}
        </>
      )}
      {can('content:publish') && !staged && (
        <details>
          <summary>Automatic unpublishing</summary>
          {expiration && (
            <p>
              {expiration.status} · {dateLabel(expiration.scheduled_for)}
            </p>
          )}
          <form
            onSubmit={e => {
              e.preventDefault();
              void perform('expiration', 'Expiration scheduled.', {
                expected_version: expiration?.version ?? 0,
                scheduled_for: new Date(when).toISOString(),
              });
            }}
          >
            <input
              type="datetime-local"
              aria-label="Unpublish at"
              required
              value={when}
              onChange={e => setWhen(e.target.value)}
            />
            <button>Schedule expiration</button>
          </form>
          {expiration?.status === 'scheduled' && (
            <button
              onClick={() =>
                perform(
                  'expiration',
                  'Expiration cancelled.',
                  { expected_version: expiration.version },
                  'delete',
                )
              }
            >
              Cancel expiration
            </button>
          )}
        </details>
      )}
      {can('content:publish') && !staged && (
        <button
          className="danger"
          onClick={() => {
            if (confirm('Unpublish these exact revisions together? Drafts will be kept.'))
              void perform('unpublish', 'Release entries unpublished.');
          }}
        >
          Unpublish release
        </button>
      )}
      {error && <p role="alert">{error}</p>}
    </Modal>
  );
}
export function ReleaseManager(props: Access & { initial?: string }) {
  const [id, open] = useState(props.initial || ''),
    [rows, setRows] = useState<Release[]>([]),
    [cursor, setCursor] = useState<string>(),
    [more, setMore] = useState<string>(),
    [error, setError] = useState(''),
    [notice, setNotice] = useState(''),
    [version, refresh] = useState(0);
  useEffect(() => {
    let active = true;
    props.client
      .raw('get', '/v1/releases', { query: { limit: 50, after: cursor } })
      .then(page => {
        if (active) {
          setRows(old => (cursor ? [...old, ...page.items] : page.items));
          setMore(page.next_cursor);
        }
      })
      .catch(e => {
        if (active) setError(errorText(e));
      });
    return () => {
      active = false;
    };
  }, [version, cursor]);
  return (
    <>
      <h1>Releases</h1>
      <p>Review exact revisions, approve changes and manage schedules.</p>
      {notice && (
        <div role="status" className="notice">
          {notice}
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      <div className="releases">
        {!rows.length && !error && (
          <p>Select entries in a collection to stage your first release.</p>
        )}
        {rows.map(r => (
          <button key={r.id} onClick={() => open(r.id)}>
            <PackageOpen />
            <span>
              {r.title || r.id}
              <small>
                {r.entry_count} {r.entry_count === 1 ? 'entry' : 'entries'} ·{' '}
                {dateLabel(r.created_at)}
              </small>
            </span>
            <small>
              {r.state === 'published'
                ? 'Published previously'
                : r.schedule_status === 'scheduled' && r.scheduled_for
                  ? 'Scheduled · ' + dateLabel(r.scheduled_for)
                  : r.schedule_status === 'failed'
                    ? 'Schedule failed'
                    : 'Staged'}
            </small>
            <ChevronRight />
          </button>
        ))}
        {more && (
          <button
            onClick={() => {
              setCursor(more);
              setMore(undefined);
            }}
          >
            Load more
          </button>
        )}
      </div>
      {id && (
        <ReleaseReview
          {...props}
          id={id}
          close={() => open('')}
          done={msg => {
            open('');
            setCursor(undefined);
            setNotice(msg);
            refresh(n => n + 1);
          }}
        />
      )}
    </>
  );
}
