import { useEffect, useRef, useState } from 'react';
import { Link2, Pencil } from 'lucide-react';
import type { SupaCMS } from '@supacms/client';
import type { ComponentSession } from '@supacms/client/preview';
import { type PageRow, type Section, badLink } from './layout';
import { SectionKinds, SectionProperties, SectionPreview } from './builder';
import { refreshShared } from './shared';
import { errorText, type Item } from './types';

type Props = {
  client: SupaCMS;
  session: ComponentSession;
  entry: Item;
  source: { entry?: string; revision?: number; index: number };
  row: Section;
  inserting?: boolean;
  done: (message?: string) => void;
};
export function SiteSectionEditor({ client, session, entry, source, row, inserting, done }: Props) {
  const [initial] = useState({ source, row });
  const [value, set] = useState(row);
  const [detach, local] = useState(false);
  const [busy, wait] = useState(false);
  const [error, fail] = useState('');
  const panel = useRef<HTMLFormElement>(null);
  const shared = !!initial.source.entry && !detach;
  const changed = inserting || detach || JSON.stringify(value) !== JSON.stringify(initial.row);
  useEffect(() => {
    const el = panel.current!;
    el.querySelector<HTMLInputElement | HTMLTextAreaElement>('input,textarea')?.focus({
      preventScroll: true,
    });
    el.scrollIntoView({ block: 'nearest' });
  }, []);
  useEffect(() => {
    if (!changed && !busy) return;
    function guard(e: BeforeUnloadEvent) {
      e.preventDefault();
      e.returnValue = true;
    }
    window.addEventListener('beforeunload', guard);
    return () => window.removeEventListener('beforeunload', guard);
  }, [changed, busy]);
  function close() {
    if (!busy) {
      session.close();
      done();
    }
  }
  async function save() {
    if (busy || !changed || badLink(value)) return;
    if (!session.active()) {
      fail('This preview expired. Copy your changes before leaving.');
      return;
    }
    wait(true);
    fail('');
    try {
      const key = shared ? initial.source.entry! : entry.id;
      const layout = (entry.data.layout ?? []) as PageRow[];
      const operation = shared
        ? { op: 'set', path: '/section', value }
        : {
            op: 'set',
            path: '/layout',
            value: inserting
              ? [...layout, value]
              : layout.map((r, i) => (i === source.index ? { ...value, _key: r._key } : r)),
          };
      const saved: Item = await client.raw('patch', '/v1/entries/{id}', {
        path: { id: key },
        body: {
          expected_revision: shared ? initial.source.revision : session.revision,
          operations: [operation],
        },
        idempotencyKey: crypto.randomUUID(),
      });
      if (shared) refreshShared(client, key, saved);
      session.close(shared ? undefined : saved.revision);
      done(shared ? 'Shared draft saved. All linked previews will update.' : 'Page draft saved.');
    } catch (e) {
      fail(errorText(e));
      wait(false);
    }
  }
  return (
    <div className="sectionEditing">
      <SectionPreview value={value} client={client} />
      <form
        ref={panel}
        aria-label="Edit section"
        onSubmit={e => {
          e.preventDefault();
          void save();
        }}
        onKeyDown={e => {
          if (e.key === 'Escape' && !document.querySelector('dialog[open]')) {
            e.preventDefault();
            close();
          }
        }}
      >
        <div className="sectionScope">
          {shared ? <Link2 size={17} /> : <Pencil size={16} />}
          <b>{shared ? 'Shared section' : 'This page only'}</b>
          {initial.source.entry && (
            <button type="button" disabled={busy} onClick={() => local(!detach)}>
              {detach ? 'Keep linked' : 'Detach for this page'}
            </button>
          )}
        </div>
        {initial.source.entry && (
          <p>
            {shared
              ? 'Saving updates every draft that uses this section. Published pages stay unchanged until publication.'
              : 'Saving creates an independent copy here. Other pages keep the shared section.'}
          </p>
        )}
        <SectionProperties
          client={client}
          can={s => s === 'asset:read' || s === 'asset:write'}
          value={value}
          change={set}
          disabled={busy}
        />
        {badLink(value) && (
          <p role="alert">Include a button label and valid web address together.</p>
        )}
        {error && <p role="alert">{error}</p>}
        <div className="sectionSave">
          <button type="button" disabled={busy} onClick={close}>
            Cancel
          </button>
          <button className="primary" disabled={busy || !changed || badLink(value)}>
            {busy ? 'Saving…' : shared ? 'Save shared draft' : 'Save page draft'}
          </button>
        </div>
      </form>
    </div>
  );
}

export function NewSiteSection(props: Pick<Props, 'client' | 'entry' | 'session' | 'done'>) {
  const [row, choose] = useState<Section>();
  const picker = useRef<HTMLDivElement>(null);
  useEffect(() => {
    picker.current?.querySelector('button')?.focus();
  }, []);
  function cancel() {
    props.session.close();
    props.done();
  }
  const layout = props.entry.data.layout;
  if (row)
    return (
      <SiteSectionEditor
        {...props}
        row={row}
        inserting
        source={{ index: Array.isArray(layout) ? layout.length : 0 }}
      />
    );
  return (
    <div
      className="blockChooser"
      ref={picker}
      role="group"
      aria-label="Choose section type"
      onKeyDown={e => {
        if (e.key === 'Escape') cancel();
      }}
    >
      <div className="blockCount">
        Choose section type
        <button type="button" onClick={cancel}>
          Cancel
        </button>
      </div>
      <SectionKinds add={next => choose({ ...next, _key: crypto.randomUUID() })} />
    </div>
  );
}
