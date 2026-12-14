import { useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { SupaCMS } from '@supacms/client';
import { Link2, Unlink, RefreshCw } from 'lucide-react';
import { Modal } from './releases';
import { badLink, sharedSectionsModel, type LinkedSection, type Section } from './layout';
import {
  isSharedItem,
  createShared,
  linkSource,
  saveShared,
  refreshShared,
  useShared,
  type SharedItem,
} from './shared';
import { errorText, type Item, type Model } from './types';
import { SectionProperties } from './builder';
import './shared.css';

type Access = { client: SupaCMS; can: (scope: string) => boolean };

function Published({
  client,
  id,
  revision,
  children,
}: {
  client: SupaCMS;
  id: string;
  revision: number;
  children: (item: SharedItem) => ReactNode;
}) {
  const [item, set] = useState<SharedItem>();
  const [error, fail] = useState('');
  useEffect(() => {
    const ac = new AbortController();
    client
      .raw('get', '/v1/entries/{id}/revisions/{revision}', {
        path: { id, revision: String(revision) },
        signal: ac.signal,
      })
      .then(value => {
        if (ac.signal.aborted) return;
        if (!isSharedItem(value)) throw Error('Published section unavailable.');
        set(value);
      })
      .catch(e => {
        if (!ac.signal.aborted) fail(errorText(e));
      });
    return () => ac.abort();
  }, [id, client, revision]);
  return item ? children(item) : <small>{error || 'Loading published section…'}</small>;
}

export function Resolved({
  client,
  row,
  published,
  children,
}: {
  client: SupaCMS;
  row: LinkedSection;
  published?: boolean;
  children: (item: SharedItem) => ReactNode;
}) {
  const { item, error } = useShared(client, row.reference);
  if (item && published && item.published_revision !== item.revision) {
    if (!item.published_revision) return <small>Section unpublished.</small>;
    return (
      <Published
        key={item.id + ':' + item.published_revision}
        id={item.id}
        revision={item.published_revision}
        client={client}
      >
        {children}
      </Published>
    );
  }
  if (item) return children(item);
  return (
    <div className="sharedNotice">
      {error ? (
        <>
          <small role="alert">{error}</small>
          <button type="button" onClick={() => refreshShared(client, row.reference)}>
            <RefreshCw />
            Retry
          </button>
        </>
      ) : (
        <small>Loading shared section…</small>
      )}
    </div>
  );
}

export function Promote({
  client,
  can,
  row,
  source,
  name,
  onLinked,
}: {
  row: Section;
  source?: Item;
  name: string;
  onLinked: (linked: LinkedSection) => void;
} & Access) {
  const [open, toggle] = useState(false);
  return (
    <>
      <button
        type="button"
        className="makeShared"
        disabled={badLink(row)}
        onClick={() => toggle(true)}
      >
        <Link2 />
        {source ? 'Link' : 'Make shared'}
      </button>
      {open &&
        createPortal(
          <PromoteDialog
            client={client}
            can={can}
            row={row}
            source={source}
            name={name}
            close={() => toggle(false)}
            onLinked={linked => {
              toggle(false);
              onLinked(linked);
            }}
          />,
          document.body,
        )}
    </>
  );
}
function PromoteDialog({
  client,
  can,
  row,
  source,
  name,
  onLinked,
  close,
}: {
  row: Section;
  source?: Item;
  name: string;
  onLinked: (linked: LinkedSection) => void;
  close: () => void;
} & Access) {
  const [busy, wait] = useState(false);
  const [error, fail] = useState('');
  const [installed, ready] = useState<boolean>();
  const [created, setCreated] = useState<SharedItem>();
  const [request] = useState(() => crypto.randomUUID());
  const [title, rename] = useState((row.heading || row.body || 'Shared section').slice(0, 160));
  useEffect(() => {
    const ac = new AbortController();
    client
      .raw('get', '/v1/models', { signal: ac.signal })
      .then(page => {
        if (!ac.signal.aborted)
          ready(page.items.some((m: Model) => m.id === sharedSectionsModel.id));
      })
      .catch(e => {
        if (!ac.signal.aborted) fail(errorText(e));
      });
    return () => ac.abort();
  }, [client]);
  async function submit() {
    wait(true);
    fail('');
    try {
      if (installed === false) {
        await client.raw('post', '/v1/models', {
          body: { ...sharedSectionsModel, delivery: 'private' },
          idempotencyKey: crypto.randomUUID(),
        });
        ready(true);
      }
      const result = created || (await createShared(client, title.trim(), row, request));
      setCreated(result);
      const linked: LinkedSection = { _key: row._key, kind: 'shared', reference: result.id };
      if (source) await linkSource(client, source, name, linked);
      onLinked(linked);
    } catch (e) {
      fail(errorText(e));
    } finally {
      wait(false);
    }
  }
  return (
    <Modal title="Create shared section" busy={busy} close={close}>
      <div className="sharedForm">
        <label>
          Section name
          <input
            maxLength={160}
            value={title}
            disabled={!!created}
            onChange={e => rename(e.target.value)}
          />
        </label>
        <p>
          {source
            ? 'This saves a link in the draft of “' +
              String(source.data.title || source.id) +
              '” and adds the same link here.'
            : 'This creates a shared draft and replaces this section with a link.'}{' '}
          Save this page to keep the link. Publish the shared section separately.
        </p>
        {installed === false && (
          <p>
            {can('schema:write')
              ? 'This also creates a private Shared sections collection.'
              : 'An administrator must create the Shared sections collection first.'}
          </p>
        )}
        {error && (
          <p role="alert">
            {error} {created && 'The shared draft exists. Find it in Reuse before trying again.'}
          </p>
        )}
        <button
          type="button"
          className="primary"
          disabled={
            !title.trim() || installed === undefined || (!installed && !can('schema:write'))
          }
          onClick={() => void submit()}
        >
          {created
            ? 'Retry source link'
            : source
              ? 'Create and link both drafts'
              : 'Create shared draft'}
        </button>
      </div>
    </Modal>
  );
}

function Edit({ client, can, item, close }: Access & { item: SharedItem; close: () => void }) {
  // Keep the opening revision while a writer is editing, even when another tab saves.
  const [base] = useState(item);
  const [row, change] = useState(base.data.section);
  const [busy, wait] = useState(false);
  const [error, fail] = useState('');
  async function save() {
    wait(true);
    try {
      await saveShared(client, base, row);
      close();
    } catch (e) {
      fail(errorText(e));
      wait(false);
    }
  }
  return (
    <Modal title="Edit shared section" busy={busy} close={close}>
      <div className="sharedForm">
        <strong>{base.data.title}</strong>
        <small>
          Changes apply to every linked preview. Publish the shared draft separately to update live
          pages.
        </small>
        <SectionProperties value={row} change={change} client={client} can={can} disabled={busy} />
        {badLink(row) && <p role="alert">Provide a complete button label and HTTP or HTTPS URL.</p>}
        {error && <p role="alert">{error}</p>}
        <button
          type="button"
          className="primary"
          disabled={badLink(row) || row === base.data.section}
          onClick={() => void save()}
        >
          Save shared draft
        </button>
      </div>
    </Modal>
  );
}
export function LinkedControls({
  client,
  can,
  item,
  detach,
}: Access & { item: SharedItem; detach: (row: Section) => void }) {
  const [editing, toggle] = useState(false);
  return (
    <div className="linkedControls">
      <small>
        Shared draft · Revision {item.revision}
        {item.published_revision === item.revision ? ' · Published' : ' · Unpublished changes'}
      </small>
      <button type="button" onClick={() => toggle(true)}>
        <Link2 />
        Edit shared section
      </button>
      <button type="button" onClick={() => detach(item.data.section)}>
        <Unlink />
        Detach
      </button>
      {editing &&
        createPortal(
          <Edit item={item} client={client} can={can} close={() => toggle(false)} />,
          document.body,
        )}
    </div>
  );
}
