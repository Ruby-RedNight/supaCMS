import { CompositionView, blockTarget } from './composition-view';
import { useEffect, useState } from 'react';
import { Copy } from 'lucide-react';
import type { SupaCMS } from '@supacms/client';
import type { ComponentSession } from '@supacms/client/preview';
import { StructuredBlocks } from './structured';
import { BlockPreview } from './block-preview';
import { fieldSource } from '@supacms/client/preview';
import { errorText, text, type Item, type Data, type Schema } from './types';

type Props = {
  field: string;
  schema: Schema;
  client: SupaCMS;
  entry: Item;
  session: ComponentSession;
  done: () => void;
};

export function SiteBlocks({ client, entry, session, done, field, schema }: Props) {
  const controlId = field === 'navigation' ? 'site-navigation' : 'site-blocks';
  const [selection] = useState(() => blockTarget(session.target));
  const [selected] = useState(
    () =>
      selection?.key ??
      session.target.closest<HTMLElement>('.siteBlocks > [data-block-key]')?.dataset.blockKey,
  );
  const rows = entry.data[field];
  const full = Array.isArray(rows) && rows.length >= (schema.maxItems ?? Infinity);
  const initial = text(entry.data[field] ?? []);
  const [value, set] = useState(initial);
  const [busy, wait] = useState(false);
  const [error, fail] = useState('');
  const [copied, confirmCopy] = useState(false);
  const changed = value !== initial;
  useEffect(() => {
    if (!selected || selection) return;
    const row = document.getElementById(controlId + '-row-' + selected);
    row
      ?.querySelector<HTMLElement>('.blockFields :is(input,textarea,button)')
      ?.focus({ preventScroll: true });
    row?.scrollIntoView({ block: 'nearest' });
  }, [selected, selection]);
  useEffect(() => {
    if (!changed && !busy) return;
    function guard(e: BeforeUnloadEvent) {
      e.preventDefault();
      e.returnValue = true;
    }
    window.addEventListener('beforeunload', guard);
    return () => window.removeEventListener('beforeunload', guard);
  }, [changed, busy]);
  function cancel() {
    if (busy) return;
    session.close();
    done();
  }
  async function save() {
    if (!changed || busy) return;
    if (!session.active()) return fail('Preview expired. Copy your edits before leaving.');
    wait(true);
    fail('');
    try {
      const saved = await client.raw('patch', '/v1/entries/{id}', {
        path: { id: entry.id },
        body: {
          expected_revision: session.revision,
          operations: [
            { op: 'set', path: fieldSource(entry.id, field).field, value: JSON.parse(value) },
          ],
        },
        idempotencyKey: crypto.randomUUID(),
      });
      session.close(saved.revision);
      done();
    } catch (e) {
      fail(errorText(e));
      wait(false);
    }
  }
  async function copyContext() {
    const context = {
      entry: entry.id,
      model: entry.model,
      expected_revision: session.revision,
      path: fieldSource(entry.id, field).field,
      block_types: schema.items?.properties?.kind?.enum,
      minItems: schema.minItems ?? 0,
      maxItems: schema.maxItems ?? null,
      keys: Array.isArray(entry.data[field]) ? entry.data[field].map(row => row._key) : [],
      contract: '/v1/models/' + entry.model + '/contract',
      structure: '/v1/entries/' + entry.id + '/structure',
      ...(selection && {
        selected_path:
          fieldSource(entry.id, field).field +
          '/@' +
          selection.key +
          (selection.field ? fieldSource(entry.id, selection.field).field : '') +
          (selection.child ? '/@' + selection.child : ''),
      }),
    };
    try {
      await navigator.clipboard.writeText(JSON.stringify(context, null, 2));
      confirmCopy(true);
    } catch {
      fail('Clipboard unavailable. Allow clipboard access to copy the container context.');
    }
  }
  return (
    <div className="sectionEditing siteBlockEditor">
      <form
        aria-label="Edit blocks"
        onSubmit={e => {
          e.preventDefault();
          void save();
        }}
        onKeyDown={e => {
          if (e.key === 'Escape' && !document.querySelector('dialog[open]')) {
            e.preventDefault();
            cancel();
          }
        }}
      >
        <div className="blockCount">
          <strong>{schema.title || 'Blocks'}</strong>
          {!changed && (
            <button
              type="button"
              title="Copy the container path, revision and limits as JSON"
              onClick={copyContext}
            >
              <Copy size={15} />
              {copied ? 'Context copied' : 'Copy context'}
            </button>
          )}
        </div>
        <StructuredBlocks
          client={client}
          can={s => s === 'asset:read' || s === 'asset:write'}
          selection={selection}
          schema={schema}
          value={value}
          id={controlId}
          disabled={busy}
          focus={() => {}}
          change={set}
          inline={{
            selected,
            adding: !selected && !full,
            cancelPicker: () => {
              if (!changed && !selected) cancel();
            },
            preview: row =>
              schema.items?.['x-cms-ui']?.widget === 'registered-block' ? (
                <CompositionView
                  client={client}
                  value={[row]}
                  schema={schema}
                  choose={hit =>
                    document.dispatchEvent(
                      new CustomEvent('supacms:focus-block', {
                        detail: { ...hit, id: controlId },
                      }),
                    )
                  }
                  change={([next]) =>
                    set(text(JSON.parse(value).map((r: Data) => (r._key === row._key ? next : r))))
                  }
                />
              ) : (
                <BlockPreview client={client} rows={[row]} />
              ),
          }}
        />
        {error && <p role="alert">{error}</p>}
        <div className="sectionSave">
          <button type="button" disabled={busy} onClick={cancel}>
            Cancel
          </button>
          <button className="primary" disabled={!changed || busy}>
            {busy ? 'Saving…' : 'Save draft'}
          </button>
        </div>
      </form>
    </div>
  );
}
