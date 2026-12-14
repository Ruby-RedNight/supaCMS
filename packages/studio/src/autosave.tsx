import { useState, useEffect } from 'react';
import type { SupaCMS } from '@supacms/client';
import { Modal } from './releases';
import { type Item, type Data, type Model, errorText, label, text } from './types';
import './autosave.css';

export type Edits = Record<string, string>;

// A field may change again, even back to its original value, while a PATCH is in flight.
export function pendingEdits(base: Data, sent: Edits, current: Edits): Edits {
  const remaining = { ...current };
  for (const [key, value] of Object.entries(sent)) {
    const latest = current[key] ?? text(base[key]);
    if (latest === value) delete remaining[key];
    else remaining[key] = latest;
  }
  return remaining;
}

export function useAutosavePreference(client: SupaCMS, actor: string) {
  const key = JSON.stringify(['studio.autosave', client.baseUrl.href, actor]);
  const [enabled, set] = useState(() => {
    try {
      return sessionStorage.getItem(key) === 'on';
    } catch {
      return false;
    }
  });
  return {
    enabled,
    toggle: () => {
      set(!enabled);
      try {
        sessionStorage.setItem(key, enabled ? 'off' : 'on');
      } catch {
        /* Still usable when browser storage is disabled. */
      }
    },
  };
}

type Props = {
  client: SupaCMS;
  item: Item;
  model: Model;
  edits: Edits;
  data: Data;
  apply: (item: Item, edits: Edits) => void;
  close: () => void;
};
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const display = (value: unknown) =>
  value === undefined
    ? '(removed)'
    : value === ''
      ? '(empty)'
      : value === null
        ? 'null'
        : text(value);
export function ResolveDraft({ client, item, model, edits, data, apply, close }: Props) {
  const [latest, set] = useState<Item>();
  const [error, fail] = useState('');
  const [choices, choose] = useState<Record<string, 'mine' | 'theirs'>>({});
  useEffect(() => {
    const ac = new AbortController();
    client
      .raw('get', '/v1/entries/{id}', { path: { id: item.id }, signal: ac.signal })
      .then(result => {
        if (!ac.signal.aborted) set(result);
      })
      .catch(e => {
        if (!ac.signal.aborted) fail(errorText(e));
      });
    return () => ac.abort();
  }, [client, item.id]);
  const changed = latest
    ? Array.from(new Set([...Object.keys(item.data), ...Object.keys(latest.data)])).filter(
        key => !same(item.data[key], latest.data[key]),
      )
    : [];
  const overlapping = changed.filter(
    key => Object.hasOwn(edits, key) && !same(data[key], latest?.data[key]),
  );
  const independent = changed.filter(key => !overlapping.includes(key));
  return (
    <Modal title="Review draft changes" busy={false} close={close}>
      {error ? (
        <p role="alert">{error}</p>
      ) : !latest ? (
        <p>Loading latest draft…</p>
      ) : latest.status === 'archived' ? (
        <p>This entry was archived. Copy your unsaved edits before leaving.</p>
      ) : (
        <>
          <p>
            Revision {latest.revision} was saved{latest.actor ? ' by ' + latest.actor : ''}. Changes
            to separate fields will be combined.{' '}
            {overlapping.length
              ? 'Choose a version for each overlapping field.'
              : 'No fields need a decision.'}
          </p>
          {independent.length > 0 && (
            <p>
              Updated on the server ·{' '}
              {independent.map(k => model.schema.properties?.[k]?.title || label(k)).join(', ')}
            </p>
          )}
          {overlapping.map(key => (
            <section className="mergeField" key={key}>
              <h3>{model.schema.properties?.[key]?.title || label(key)}</h3>
              <details>
                <summary>Original value</summary>
                <pre>{display(item.data[key])}</pre>
              </details>
              {(['mine', 'theirs'] as const).map(side => (
                <button
                  key={side}
                  aria-pressed={choices[key] === side}
                  onClick={() => choose({ ...choices, [key]: side })}
                >
                  <strong>{side === 'mine' ? 'Keep mine' : 'Use latest'}</strong>
                  <span>{display(side === 'mine' ? data[key] : latest.data[key])}</span>
                </button>
              ))}
            </section>
          ))}
          <p>
            Applying updates your editor.{' '}
            {overlapping.length
              ? 'Review the result before saving.'
              : 'Your local changes will remain unsaved.'}
          </p>
          <div className="dialogActions">
            <button onClick={close}>Cancel</button>
            <button
              className="primary"
              disabled={overlapping.some(k => !Object.hasOwn(choices, k))}
              onClick={() => {
                const keep = { ...edits };
                for (const key of Object.keys(edits)) {
                  if (choices[key] === 'theirs' || same(data[key], latest.data[key]))
                    delete keep[key];
                }
                apply(latest, keep);
              }}
            >
              Apply changes
            </button>
          </div>
        </>
      )}
    </Modal>
  );
}
