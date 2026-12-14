import { useLayoutEffect, useState } from 'react';
import { Check, X, Undo2 } from 'lucide-react';
import { CMSApiError, type SupaCMS } from '@supacms/client';
import { planReview, type ReviewEdit as Edit } from '@supacms/client';
import { errorText, label, text, type Data, type Item } from './types';
import { post } from './releases';
import './visual-review.css';

export type Proposal = {
  title: string;
  operations: {
    model: string;
    expected_revision: number | null;
    entry: string;
    before: Data | null;
    data: Data;
  }[];
  edits: Edit[];
};
function parts(path: string) {
  return path
    .split('/')
    .slice(1)
    .map(s => s.replaceAll('~1', '/').replaceAll('~0', '~'));
}
const actions = {
  add: 'Added',
  remove: 'Removed',
  replace: 'Changed',
  reorder: 'Reordered',
  create: 'Created',
};
function editName(edit: Edit) {
  const keys = parts(edit.path).filter(k => !k.startsWith('@'));
  const value = (edit.after ?? edit.before) as Data | undefined;
  if (typeof value?.kind === 'string') keys.push(value.kind);
  return keys.map(label).join(' › ') || 'Entry';
}

function locate(edit: Edit, id: string, data: Data) {
  if (edit.entry !== id)
    return document.querySelector<HTMLElement>(
      '[data-review-entry="' + CSS.escape(edit.entry) + '"]',
    );
  const [field, ...keys] = parts(edit.path);
  let el = document.querySelector<HTMLElement>(
    '.siteDemo [data-cms-field="' + CSS.escape('/' + field) + '"]',
  );
  let value: unknown = data[field];
  for (const key of keys) {
    if (!el) break;
    if (key.startsWith('@') && Array.isArray(value)) {
      const k = key.slice(1);
      const index = value.findIndex(r => r?._key === k);
      const name = CSS.escape(k);
      const child: HTMLElement | null = el.querySelector(
        '[data-composition-key="' +
          name +
          '"],[data-child="' +
          name +
          '"],[data-block-key="' +
          name +
          '"],[data-page-section="' +
          index +
          '"]',
      );
      if (child) el = child;
      value = value[index];
    } else {
      value = (value as Data)?.[key];
      el = el.querySelector<HTMLElement>('[data-slot="' + CSS.escape(key) + '"]') ?? el;
    }
  }
  return el;
}

// Emphasize only the changed words while preserving whitespace and punctuation.
function compareWords(value: unknown, other: unknown) {
  if (typeof value !== 'string' || typeof other !== 'string' || !value) return;
  const tokens = value.split(/(\s+)/),
    base = other.split(/(\s+)/);
  const max = Math.min(tokens.length, base.length);
  let start = 0,
    end = 0;
  while (start < max && tokens[start] === base[start]) start++;
  while (end < max - start && tokens.at(-1 - end) === base.at(-1 - end)) end++;
  return (
    <>
      {tokens.slice(0, start).join('')}
      <mark>{tokens.slice(start, tokens.length - end).join('')}</mark>
      {tokens.slice(tokens.length - end).join('')}
    </>
  );
}

function Comparison({ edit: e }: { edit: Edit }) {
  const [open, toggle] = useState(false);
  const complex = [e.before, e.after].some(v => v !== null && typeof v === 'object');
  const show = (v: unknown) =>
    v === undefined ? 'Absent' : v === '' ? 'Empty string' : v === null ? 'null' : text(v);
  return (
    <>
      <button className="changeDetails" aria-expanded={open} onClick={() => toggle(!open)}>
        {open ? 'Hide details' : complex ? 'See exact values' : 'Field path'}
      </button>
      {open && (
        <code>
          {e.entry}
          {e.path}
        </code>
      )}
      {(!complex || open) && (
        <div className="changeValues">
          <div>
            <small>Original value</small>
            {compareWords(e.before, e.after) ?? show(e.before)}
          </div>
          <div>
            <small>Proposed value</small>
            {compareWords(e.after, e.before) ?? show(e.after)}
          </div>
        </div>
      )}
    </>
  );
}

export function useVisualReview(
  client: SupaCMS,
  proposal: string | null,
  info: Proposal | undefined,
  entry: Item | undefined,
  fields: string[],
  registered: string[],
) {
  const [choices, set] = useState<Record<number, boolean>>({});
  const [view, switchTo] = useState<'Original' | 'Proposed' | 'Review'>('Review');
  const [busy, wait] = useState(false),
    [error, fail] = useState(''),
    [message, finish] = useState('');
  const edits = info?.edits ?? [];
  const id = entry?.id ?? '';
  const op = info?.operations.find(o => o.entry === id);
  const pending = edits.filter((_, i) => choices[i] === undefined).length;
  const flags = edits.map((_, i) => choices[i] !== false);
  const accepted = flags.filter(Boolean).length - pending;
  const snapshots = new Map<string, Item | null>();
  if (info) {
    const selected = view === 'Review' ? planReview(info.operations, flags).selected : [];
    for (const operation of info.operations) {
      const data =
        view === 'Proposed'
          ? operation.data
          : (selected.find(o => o.entry === operation.entry)?.data ?? operation.before);
      snapshots.set(
        operation.entry,
        data
          ? {
              data,
              id: operation.entry,
              model: operation.model,
              revision: operation.expected_revision ?? 0,
              published_revision: null,
              status: 'draft',
            }
          : null,
      );
    }
  }
  const data = info ? (snapshots.get(id)?.data ?? {}) : (entry?.data ?? {});
  useLayoutEffect(() => {
    if (!info || message) return;
    const marked = new Set<HTMLElement>();
    edits.forEach((e, i) => {
      const targets =
        e.entry === id
          ? [locate(e, id, data)]
          : document.querySelectorAll<HTMLElement>(
              '[data-review-entry="' + CSS.escape(e.entry) + '"]',
            );
      for (const target of targets) {
        if (!target) continue;
        marked.add(target);
        target.dataset.reviewState =
          choices[i] === undefined ? 'pending' : choices[i] ? 'accepted' : 'rejected';
      }
    });
    return () => marked.forEach(el => delete el.dataset.reviewState);
  }, [info, choices, data, edits, id, message]);

  function jump(i: number) {
    const el = document.getElementById('edit-' + i);
    if (!el) return;
    el.focus({ preventScroll: true });
    const card = el.getBoundingClientRect();
    const target = locate(edits[i], id, data)?.getBoundingClientRect();
    const top = (document.querySelector('.proposalBar')?.getBoundingClientRect().bottom ?? 0) + 18;
    const available = window.innerHeight - top - 16;
    const first = Math.min(target?.top ?? card.top, card.top);
    // Keep the rendered change and its controls together when they fit.
    const start = card.bottom - first <= available ? first : card.top;
    window.scrollBy(0, start - top - Math.max(0, (available - (card.bottom - start)) / 2));
  }
  async function save() {
    if (busy || pending || !proposal) return;
    wait(true);
    fail('');
    try {
      const url = 'changesets/' + proposal;
      if (accepted) await post(client, url + '/commit', { accepted_edits: flags });
      else
        await post(client, url + '/reject', {
          reason: 'All changes declined during visual review.',
        });
      switchTo('Review');
      finish(
        accepted
          ? accepted +
              ' accepted · ' +
              (edits.length - accepted) +
              ' rejected. Draft saved. Publication unchanged.'
          : 'Proposal rejected. No drafts changed.',
      );
    } catch (e) {
      const issue = e instanceof CMSApiError && Array.isArray(e.details) ? e.details[0] : undefined;
      const problem = issue?.details?.[0];
      if (issue?.code === 'revision_conflict' || issue?.code === 'schema_conflict')
        fail(
          'The draft or model changed during review. No edits were saved. Ask your harness for a fresh proposal.',
        );
      else if (problem?.message)
        fail(
          'Check ' +
            issue.entry +
            (problem.instancePath ?? '') +
            ' — ' +
            problem.message +
            '. Undo a choice and try again.',
        );
      else
        fail(
          errorText(e) +
            ' Your choices are still here. Check the draft and proposal before retrying.',
        );
    } finally {
      wait(false);
    }
  }
  function decide(i: number, value?: boolean) {
    const next = { ...choices };
    if (value === undefined) delete next[i];
    else next[i] = value;
    set(next);
    switchTo('Review');
    fail('');
    // Rejecting an insertion can move its controls out of the removed row.
    requestAnimationFrame(() => {
      const card = document.getElementById('edit-' + i);
      if (!card) return;
      const rect = card.getBoundingClientRect();
      if (rect.bottom < 120 || rect.top > window.innerHeight) jump(i);
    });
  }
  const items = edits
    .map((edit, i) => {
      if (edit.entry !== id) {
        const layout = Array.isArray(data.layout)
          ? data.layout.findIndex(r => r.reference === edit.entry)
          : -1;
        if (layout >= 0) return { edit, i, field: 'layout', row: undefined, order: layout };
        for (const field of registered) {
          const rows = Array.isArray(data[field]) ? data[field] : [];
          const order = rows.findIndex(r =>
            [r, ...[r.left, r.right, r.cards].filter(Array.isArray).flat()].some(
              b => Array.isArray(b.products) && b.products.includes(edit.entry),
            ),
          );
          if (order >= 0) return { edit, i, field, row: rows[order]._key, order };
        }
      }
      const [field, block] = parts(edit.path);
      const here = edit.entry === id && fields.includes(field);
      const rows = data[field];
      const row =
        here &&
        registered.includes(field) &&
        Array.isArray(rows) &&
        rows.some(r => '@' + r._key === block)
          ? block.slice(1)
          : undefined;
      // Display in page order. The original index always addresses the API decision.
      const position = op?.data[field] ?? op?.before?.[field];
      const order = Array.isArray(position) ? position.findIndex(r => '@' + r?._key === block) : -1;
      return { edit, i, field: here ? field : '', row, order };
    })
    .sort((a, b) => fields.indexOf(a.field) - fields.indexOf(b.field) || a.order - b.order);
  const numbers = new Map(items.map(({ i }, n) => [i, n + 1]));
  function cards(field = '', row?: string) {
    if (message) return null;
    return items
      .filter(x => x.field === field && x.row === row)
      .map(({ edit: e, i }) => (
        <div
          className="changeCard"
          role="group"
          aria-label={editName(e) + ' change'}
          data-choice={choices[i]}
          key={i}
          id={'edit-' + i}
          tabIndex={-1}
        >
          <div className="changeHeading">
            <b>
              {numbers.get(i)} · {actions[e.kind]} {editName(e)}
            </b>
            <div className="changeButtons">
              {choices[i] === undefined ? (
                <>
                  <button disabled={busy} onClick={() => decide(i, true)}>
                    <Check size={15} />
                    Accept
                  </button>
                  <button disabled={busy} onClick={() => decide(i, false)}>
                    <X size={15} />
                    Reject
                  </button>
                </>
              ) : (
                <>
                  <b>{choices[i] ? 'Accepted' : 'Rejected'}</b>
                  <button disabled={busy} onClick={() => decide(i)}>
                    <Undo2 size={15} />
                    Undo
                  </button>
                </>
              )}
            </div>
          </div>
          {(!field || e.entry !== id) && (
            <div>
              {e.entry} ·{' '}
              {e.entry === id
                ? 'Entry details'
                : field
                  ? 'Linked entry · affects every use'
                  : 'Other entry in this proposal'}
            </div>
          )}
          <Comparison edit={e} />
        </div>
      ));
  }
  const bar = proposal && info && (
    <>
      <div className="proposalBar" role="region" aria-label="Proposal preview">
        <b title={proposal}>{info.title}</b>
        {message ? (
          <span role="status">{message}</span>
        ) : (
          <>
            <span aria-live="polite">
              {edits.length
                ? pending +
                  ' left · ' +
                  accepted +
                  ' accepted · ' +
                  (edits.length - pending - accepted) +
                  ' rejected'
                : 'Read only'}
            </span>
            {edits.length > 0 && (
              <select
                aria-label="Jump to change"
                value=""
                onChange={e => jump(Number(e.target.value))}
              >
                <option value="" disabled>
                  Changes ({edits.length})
                </option>
                {items.map(({ edit: e, i }) => (
                  <option value={i} key={i}>
                    {choices[i] === undefined ? '○' : choices[i] ? '✓' : '×'} {numbers.get(i)} ·{' '}
                    {editName(e)} · {e.entry}
                  </option>
                ))}
              </select>
            )}
            {op?.before &&
              (['Original', 'Proposed', 'Review'] as const).map(v => (
                <button key={v} aria-pressed={view === v} onClick={() => switchTo(v)}>
                  {v}
                </button>
              ))}
            {!!edits.length && (
              <button className="primary" disabled={busy || !!pending} onClick={save}>
                {busy ? 'Saving…' : !pending && !accepted ? 'Reject proposal' : 'Save review'}
              </button>
            )}
            {error && <div role="alert">{error}</div>}
          </>
        )}
      </div>
      {cards()}
    </>
  );
  return { bar, cards, data, snapshots };
}
