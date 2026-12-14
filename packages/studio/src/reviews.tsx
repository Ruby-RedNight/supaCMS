import { useContext } from 'react';
import { editUrl, LinkContext } from './destination';
import type { ReviewEdit as Edit } from '@supacms/client';
import { useState } from 'react';
import { Modal, post } from './releases';
import { type Hub, usePage } from './hub';
import { text, errorText } from './types';

type Proposal = {
  id: string;
  title: string;
  actor: string;
  description: string;
  rejection_reason?: string;
  operation_count: number;
};
type Review = {
  edits?: Edit[];
  receipt?: { accepted_edits?: boolean[] } | null;
  valid: boolean;
  errors: unknown[];
  changes: {
    entry: string;
    model: string;
    diff: { path: string; before?: unknown; after?: unknown }[];
  }[];
};
export function Reviews({ hub }: { hub: Hub }) {
  const [status, set] = useState('proposed'),
    [note, done] = useState(''),
    [version, refresh] = useState(0);
  return (
    <>
      <div className="heading">
        <h1>Reviews</h1>
      </div>
      <div className="tabs">
        {['proposed', 'committed', 'rejected'].map((s, i) => (
          <button
            key={s}
            onClick={() => {
              set(s);
              done('');
            }}
            className={s === status ? 'active' : ''}
          >
            {['Pending', 'Accepted', 'Rejected'][i]}
          </button>
        ))}
      </div>
      {note && <p role="status">{note}</p>}
      <Proposals
        key={status + version}
        hub={hub}
        state={status}
        complete={s => {
          done(s);
          refresh(n => n + 1);
        }}
      />
    </>
  );
}
function Proposals({
  hub: h,
  state,
  complete,
}: {
  hub: Hub;
  state: string;
  complete: (s: string) => void;
}) {
  const { prettyPaths } = useContext(LinkContext);
  const feed = usePage<Proposal>(h.client, '/v1/changesets', { state });
  const [current, open] = useState<Proposal>(),
    [review, set] = useState<Review>(),
    [busy, wait] = useState(false),
    [error, fail] = useState(''),
    [reason, explain] = useState('');
  async function act(p: Proposal, action: string) {
    wait(true);
    fail('');
    try {
      if (action === 'review') {
        open(p);
        set(undefined);
        explain('');
        set(await h.client.raw('get', '/v1/changesets/{id}/review', { path: { id: p.id } }));
      } else {
        await post(
          h.client,
          'changesets/' + p.id + '/' + action,
          action === 'reject' ? { reason } : {},
        );
        complete(
          action === 'reject'
            ? 'Proposal rejected.'
            : 'Draft changes accepted. Publication is unchanged.',
        );
      }
    } catch (e) {
      fail(errorText(e));
    } finally {
      wait(false);
    }
  }
  return (
    <>
      {feed.rows.map(p => (
        <button className="feedRow" key={p.id} onClick={() => act(p, 'review')}>
          <span>
            <b>{p.title || p.id}</b>
            <small>
              {p.actor} · {p.operation_count} changes
            </small>
          </span>
        </button>
      ))}
      {feed.tail ||
        (!feed.rows.length && (
          <p>
            {state === 'proposed'
              ? 'No pending reviews. Select entries and choose Edit to propose changes.'
              : 'No proposals here.'}
          </p>
        ))}
      {current && (
        <Modal title={current.title || current.id} close={() => open(undefined)} busy={busy}>
          <p>
            {current.actor} · {current.description}
          </p>
          {current.rejection_reason && <p>Rejected · {current.rejection_reason}</p>}
          {review?.changes.map(c => (
            <section key={c.entry}>
              <b>{c.entry}</b>
              {h.demo && state === 'proposed' && review.valid && (
                <a
                  className="proposalLink"
                  target="_blank"
                  rel="noopener noreferrer"
                  href={editUrl(c.entry, prettyPaths, current.id)}
                >
                  Preview proposed page ↗
                </a>
              )}
              {review.edits && review.receipt?.accepted_edits
                ? review.edits.map(
                    (e, i) =>
                      e.entry === c.entry && (
                        <div key={i}>
                          <b>{review.receipt!.accepted_edits![i] ? 'Accepted' : 'Rejected'}</b>{' '}
                          {e.path || 'New entry'}
                          <pre>
                            <del>{text(e.before)}</del> <ins>{text(e.after)}</ins>
                          </pre>
                        </div>
                      ),
                  )
                : c.diff.map((d, i) => (
                    <div key={i}>
                      {d.path}
                      <pre>
                        <del>{text(d.before)}</del> <ins>{text(d.after)}</ins>
                      </pre>
                    </div>
                  ))}
            </section>
          ))}
          {review?.errors.length ? <pre>{text(review.errors)}</pre> : null}
          {state === 'proposed' && review && (
            <>
              {h.can('content:write') && (
                <button
                  disabled={!review.valid}
                  className="primary"
                  onClick={() => act(current, 'commit')}
                >
                  Accept draft changes
                </button>
              )}
              {(h.can('content:write') || h.can('content:approve')) && (
                <>
                  <label>
                    Reason for rejection
                    <textarea
                      value={reason}
                      onChange={e => explain(e.target.value)}
                      maxLength={2000}
                    />
                  </label>
                  <button disabled={!reason.trim()} onClick={() => act(current, 'reject')}>
                    Reject proposal
                  </button>
                </>
              )}
            </>
          )}
          {error && <p role="alert">{error}</p>}
        </Modal>
      )}
    </>
  );
}
