import { useEffect, useRef, useState } from 'react';
import { CMSApiError, type SupaCMS } from '@supacms/client';
import { Check, MessageCircle, RefreshCw, Undo2, UserRound } from 'lucide-react';
import { type Actor, type Item, errorText, label } from './types';
import { useSession } from './collaboration';
import { dateLabel, type Access } from './releases';
import './discussion.css';

type Thread = {
  id: string;
  entry_id: string;
  field: string | null;
  revision: number;
  version: number;
  assignee: string | null;
  resolved_by: string | null;
  messages: { message: string; actor: string; created_at: string }[];
};
const base = '/v1/entries/{id}/discussions';

function useDiscussions(client: SupaCMS, id?: string, field?: string) {
  const session = useSession();
  const version = session?.pulse.version;
  const previous = useRef(version);

  const [rows, setRows] = useState<Thread[]>([]);
  const [busy, setBusy] = useState(true),
    [error, fail] = useState(''),
    [more, setMore] = useState<string | null>(null);
  const [available, setAvailable] = useState(true);
  const active = useRef<AbortController | null>(null);
  async function load(after?: string, background = false) {
    active.current?.abort();
    const ac = new AbortController();
    active.current = ac;
    if (!background) setBusy(true);
    fail('');
    try {
      const page = await client.raw('get', id ? base : '/v1/discussions', {
        path: id ? { id } : undefined,
        query: { after, field, limit: id ? 10 : 4 },
        signal: ac.signal,
      });
      if (ac.signal.aborted) return;
      setAvailable(true);
      if (background) {
        setRows(old => [
          ...page.items,
          ...old.filter(t => !page.items.some((row: Thread) => t.id === row.id)),
        ]);
        return;
      }
      setRows(old =>
        after
          ? [...old, ...page.items.filter((row: Thread) => !old.some(t => t.id === row.id))]
          : page.items,
      );
      setMore(page.next_cursor);
    } catch (e) {
      if (ac.signal.aborted) return;
      if (e instanceof CMSApiError && [403, 404].includes(e.status)) setAvailable(false);
      else fail(errorText(e));
    } finally {
      if (!ac.signal.aborted) setBusy(false);
    }
  }
  useEffect(() => {
    void load();
    return () => active.current?.abort();
  }, [client, id, field]);
  useEffect(() => {
    if (!available || busy || version === previous.current) return;
    previous.current = version;
    void load(undefined, true);
  }, [available, busy, version]);

  function updated(row: Thread) {
    active.current?.abort();
    session?.refresh();
    setRows(old => [row, ...old.filter(t => t.id !== row.id)]);
  }
  const tail = busy ? (
    <p>Loading…</p>
  ) : error ? (
    <p role="alert">
      {error}
      <button type="button" onClick={() => load()}>
        Retry
      </button>
    </p>
  ) : more ? (
    <button type="button" onClick={() => load(more)}>
      Load more discussions
    </button>
  ) : null;
  return { busy, tail, rows, updated, available, refresh: () => load() };
}

export function AssignedDiscussions({
  client,
  openEntry,
}: {
  client: SupaCMS;
  openEntry: (id: string, discussion: string) => void;
}) {
  const { rows, available, tail } = useDiscussions(client);
  if (!available || (!rows.length && !tail)) return null;
  return (
    <>
      <h2>Assigned to me</h2>
      {rows.map(t => (
        <button key={t.id} onClick={() => openEntry(t.entry_id, t.id)}>
          <MessageCircle />
          <span className="assignmentPreview">
            {t.messages[0].message.slice(0, 100)}
            <small>
              {t.entry_id} · {t.messages[0].actor}
            </small>
          </span>
        </button>
      ))}
      {tail}
    </>
  );
}

function Assignment({
  actor,
  value,
  change,
}: {
  actor: Actor;
  value: string;
  change: (id: string) => void;
}) {
  return (
    <div className="assignmentControl">
      <input
        aria-label="Assignee ID"
        placeholder="Assignee ID (optional)"
        value={value}
        maxLength={80}
        onChange={e => change(e.target.value)}
      />
      <button type="button" onClick={() => change(actor.id)}>
        Assign to me
      </button>
    </div>
  );
}

type Update = (body: Record<string, unknown>, thread?: Thread) => Promise<boolean>;

function ThreadView({
  thread: t,
  actor,
  write,
  selected,
}: {
  thread: Thread;
  actor: Actor;
  write?: Update;
  selected: boolean;
}) {
  const [reply, setReply] = useState(''),
    [editing, edit] = useState(false),
    [assignee, target] = useState('');
  const el = useRef<HTMLElement>(null);
  useEffect(() => {
    if (selected) el.current?.scrollIntoView({ block: 'nearest' });
  }, [selected]);
  return (
    <section className={selected ? 'discussionThread focusedThread' : 'discussionThread'} ref={el}>
      <div className="threadHeading">
        <span>
          {t.field && label(t.field) + ' · '}Revision {t.revision}
        </span>
        {t.resolved_by ? (
          <span>
            <Check />
            Resolved by {t.resolved_by}
          </span>
        ) : (
          <span>
            <UserRound />
            {t.assignee || 'Unassigned'}
          </span>
        )}
      </div>
      {t.messages.map((m, i) => (
        <div className="discussionMessage" key={i}>
          <b>{m.actor}</b> <small>{dateLabel(m.created_at)}</small>
          <p>{m.message}</p>
        </div>
      ))}
      {write && (
        <>
          {t.resolved_by ? (
            <button type="button" onClick={() => write({ resolved: false }, t)}>
              <Undo2 />
              Reopen
            </button>
          ) : (
            <>
              {editing && (
                <>
                  <Assignment actor={actor} value={assignee} change={target} />
                  <div className="threadActions">
                    <button type="button" onClick={() => edit(false)}>
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={assignee.trim() === (t.assignee ?? '')}
                      onClick={async () => {
                        if (await write({ assignee: assignee.trim() || null }, t)) edit(false);
                      }}
                    >
                      {assignee.trim() ? 'Save assignment' : 'Unassign'}
                    </button>
                  </div>
                </>
              )}
              <div>
                <textarea
                  aria-label="Reply"
                  rows={2}
                  placeholder="Write a reply…"
                  value={reply}
                  maxLength={2000}
                  onChange={e => setReply(e.target.value)}
                />
                <div className="threadActions">
                  <button
                    type="button"
                    onClick={() => write({ resolved: true }, t)}
                    disabled={!!reply.trim()}
                  >
                    <Check />
                    Resolve
                  </button>
                  {!editing && (
                    <button
                      type="button"
                      onClick={() => {
                        target(t.assignee ?? '');
                        edit(true);
                      }}
                    >
                      {t.assignee ? 'Reassign' : 'Assign'}
                    </button>
                  )}
                  <button
                    type="button"
                    className="primary"
                    disabled={!reply.trim()}
                    onClick={async () => {
                      if (await write({ message: reply }, t)) setReply('');
                    }}
                  >
                    Reply
                  </button>
                </div>
              </div>
            </>
          )}
        </>
      )}
    </section>
  );
}

export function Discussion({ client, item, can, actor }: Access & { item: Item }) {
  if (!item.id) return <p>Save a draft to start a discussion.</p>;
  if (actor.policy?.read_fields && !can('admin'))
    return <p>Discussions require access to all fields on this entry.</p>;
  return <Discussions key={item.id} client={client} item={item} can={can} actor={actor} />;
}
function Discussions({ client, item, can, actor, field }: Access & { item: Item; field?: string }) {
  const { busy, tail, rows, updated, available, refresh } = useDiscussions(client, item.id, field);
  const [message, change] = useState(''),
    [assignee, target] = useState(''),
    [error, fail] = useState(''),
    [saving, save] = useState(false);
  const selected = new URLSearchParams(location.hash.slice(1)).get('discussion');
  const writable = can('content:write') || can('content:approve');
  const attempt = useRef({ input: '', key: '' });
  const write: Update = async (body, thread) => {
    save(true);
    fail('');
    const payload = thread
      ? { ...body, expected_version: thread.version }
      : { ...body, revision: item.revision, field };
    const input = JSON.stringify([thread?.id, payload]);
    if (attempt.current.input !== input) attempt.current = { input, key: crypto.randomUUID() };
    try {
      const row = await client.raw(thread ? 'patch' : 'post', thread ? base + '/{thread}' : base, {
        path: thread ? { id: item.id, thread: thread.id } : { id: item.id },
        body: payload,
        idempotencyKey: attempt.current.key,
      });
      updated(row);
      attempt.current = { input: '', key: '' };
      return true;
    } catch (e) {
      fail(errorText(e));
      return false;
    } finally {
      save(false);
    }
  };
  if (!available) return <p>Discussions are unavailable for this entry or server.</p>;
  return (
    <div
      className="discussionPanel"
      onKeyDown={e => {
        if (e.key === 'Enter' && e.target instanceof HTMLInputElement) e.preventDefault();
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
          e.stopPropagation();
          e.preventDefault();
        }
      }}
    >
      <div className="threadHeading">
        <b>{field ? 'Comments on ' + label(field) : 'Discussion'}</b>
        <button
          type="button"
          className="icon"
          aria-label="Refresh discussion"
          disabled={busy || saving}
          onClick={() => {
            fail('');
            void refresh();
          }}
        >
          <RefreshCw />
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      <fieldset disabled={busy || saving}>
        {writable && (
          <div>
            <textarea
              rows={3}
              aria-label="New comment"
              placeholder={
                field
                  ? 'Comment on ' + label(field) + ' · revision ' + item.revision
                  : 'Leave a comment on this saved revision…'
              }
              value={message}
              maxLength={2000}
              onChange={e => change(e.target.value)}
            />
            <Assignment actor={actor} value={assignee} change={target} />
            <div className="threadActions">
              <small>Visible to editors and readers with full entry access.</small>
              <button
                type="button"
                className="primary"
                disabled={!message.trim()}
                onClick={async () => {
                  if (await write({ message, assignee: assignee.trim() || null })) {
                    change('');
                    target('');
                  }
                }}
              >
                Post comment
              </button>
            </div>
          </div>
        )}
        {rows.map(thread => (
          <ThreadView
            key={thread.id}
            selected={thread.id === selected}
            actor={actor}
            thread={thread}
            write={writable ? write : undefined}
          />
        ))}
      </fieldset>
      {tail || (!rows.length && <p>No discussions yet.</p>)}
    </div>
  );
}

export { Collaboration, Presence } from './collaboration';
export function FieldComments({ name }: { name: string }) {
  const session = useSession();
  const [open, setOpen] = useState<boolean>();
  const anchor = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open) {
      panel.current?.querySelector('textarea')?.focus({ preventScroll: true });
      panel.current?.scrollIntoView({ block: 'nearest' });
    }
  }, [open]);
  if (!session) return null;
  const count = session.pulse.threads.find(t => t.field === name)?.open;
  const viewing = session.pulse.viewers.filter(t => t.field === name);
  return (
    <>
      <button
        type="button"
        className={'commentBadge' + (count ? ' hasThreads' : '')}
        ref={anchor}
        aria-expanded={!!open}
        aria-label={'Comments on ' + label(name)}
        title={'Comments on ' + label(name)}
        onClick={() => setOpen(!open)}
      >
        <MessageCircle size={14} />
        {count || ''}
      </button>
      {viewing.length > 0 && (
        <small className="fieldPresence">
          {viewing.map(t => (t.actor === session.actor.id ? 'Another tab' : t.actor)).join(', ')}{' '}
          here
        </small>
      )}
      {open !== undefined && (
        <div
          ref={panel}
          hidden={!open}
          className="fieldDiscussion"
          onKeyDown={e => {
            if (e.key === 'Escape') {
              e.stopPropagation();
              e.preventDefault();
              setOpen(false);
              anchor.current?.focus();
            }
          }}
        >
          <Discussions
            client={session.client}
            item={session.item}
            actor={session.actor}
            can={session.can}
            field={name}
          />
        </div>
      )}
    </>
  );
}
