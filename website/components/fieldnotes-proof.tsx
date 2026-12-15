'use client';

import { useReducer, useState } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  CodeXml,
  Eye,
  PencilLine,
  RotateCcw,
  ShieldCheck,
} from 'lucide-react';
import {
  startProof,
  proofReducer,
  ready,
  type Edition,
} from '@/lib/fieldnotes-proof';

const stages = ['edit', 'review', 'approved', 'published'] as const;
const labels = ['Draft', 'Review', 'Approve', 'Publish'];
type Cover = Edition & {
  id: string;
  model: string;
  author: string;
  category: string;
  minutes: number;
  href: string;
  blocks: number;
};

export function FieldnotesProof({ cover }: { cover: Cover }) {
  const [generation, reset] = useReducer((n: number) => n + 1, 0);
  return <Desk key={generation} cover={cover} reset={reset} />;
}
function Desk({ cover, reset }: { cover: Cover; reset: () => void }) {
  const [proof, dispatch] = useReducer(
    proofReducer,
    { title: cover.title, summary: cover.summary, revision: cover.revision },
    startProof,
  );
  const { working, published, stage } = proof;
  const [preview, show] = useState(false);
  const [inspect, open] = useState(false);
  const current = preview ? working : published;
  const step = stages.indexOf(stage);
  const changed =
    working.title !== published.title || working.summary !== published.summary;
  const editing = stage === 'edit';
  const done = stage === 'published';
  const details = {
    edit: changed
      ? 'The preview follows your edits. Readers still see the last published revision.'
      : 'Change the headline or introduction. Switch views to see what readers get.',
    review: `You’re the reviewer now. Compare draft r${working.revision} with the version readers see, r${published.revision}.`,
    approved: `The reviewer approved r${working.revision}. Editing again requires a new approval.`,
    published: `Readers now see r${published.revision} in this demo. The original article has not changed.`,
  };
  const suggested =
    cover.title === 'Content without the chrome'
      ? 'What stays when the design changes?'
      : `A closer look at ${cover.title}`.slice(0, 120);
  const activity = {
    edit: [
      'Supabase Auth',
      'In Studio, the editor signs in. The CMS checks their permission to edit this story.',
    ],
    review: [
      'Postgres',
      `Saving creates revision ${working.revision}. The public API still returns revision ${published.revision}.`,
    ],
    approved: [
      'supaCMS review',
      `The release will publish exactly revision ${working.revision}, even if a newer draft exists.`,
    ],
    published: [
      'Supabase Realtime',
      'The public API now serves the approved revision. Realtime tells subscribers when to request a fresh copy.',
    ],
  }[stage];
  const path = encodeURIComponent(cover.id);
  const requests = {
    edit: [`GET /v1/content/${path}`],
    review: [`PUT /v1/entries/${path}`, 'POST /v1/releases'],
    approved: ['POST /v1/releases/{id}/approve'],
    published: ['POST /v1/releases/{id}/publish', `GET /v1/content/${path}`],
  };
  return (
    <section
      id="desk"
      className="fn-spread"
      aria-label="Interactive publishing demo"
    >
      <article id="cover" className="fn-proof">
        <div className="fn-switch">
          <fieldset aria-label="Cover view">
            <button aria-pressed={!preview} onClick={() => show(false)}>
              <Eye size={16} />
              Reader view
            </button>
            <button aria-pressed={preview} onClick={() => show(true)}>
              <PencilLine size={15} />
              Draft preview
            </button>
          </fieldset>
          <span>
            {preview && editing && changed
              ? 'Unsaved'
              : `Revision ${current.revision}`}
          </span>
        </div>
        <picture>
          <img
            className="fn-art"
            src="/prints/lookout.svg"
            alt="A fire lookout above a forested valley at sunset"
            width="1000"
            height="600"
          />
        </picture>
        <div className="fn-caption">
          <span>{cover.category}</span> · {cover.minutes} min read ·{' '}
          {cover.author}
        </div>
        <h1>{current.title.trim() || 'Untitled story'}</h1>
        <p>{current.summary}</p>
        <a href={cover.href}>
          {cover.revision === current.revision && (!preview || !changed)
            ? 'Read the story'
            : 'Read the original story'}{' '}
          <ArrowUpRight size={17} />
        </a>
      </article>
      <aside id="controls" className="fn-panel" aria-label="Behind the story">
        <header>
          <h2>Behind the story</h2>
          <button onClick={reset} title="Restore the original story">
            <RotateCcw size={14} />
            Reset
          </button>
        </header>
        <p className="fn-safe">
          <ShieldCheck size={16} /> Simulation · Edits stay on this page.
        </p>
        <ol aria-label="Publishing workflow">
          {labels.map((label, i) => (
            <li
              key={label}
              aria-current={i === step ? 'step' : undefined}
              className={i <= step ? 'reached' : ''}
            >
              {i < step || done ? <Check size={14} /> : null}
              {label}
            </li>
          ))}
        </ol>
        <output>{details[stage]}</output>
        {editing ? (
          <div className="fn-fields">
            <label>
              Headline
              <input
                value={working.title}
                autoComplete="off"
                maxLength={120}
                onChange={(e) => {
                  dispatch({
                    type: 'edit',
                    field: 'title',
                    value: e.target.value,
                  });
                  show(true);
                }}
              />
            </label>
            <label>
              Introduction
              <textarea
                rows={3}
                autoComplete="off"
                value={working.summary}
                maxLength={500}
                onChange={(e) => {
                  dispatch({
                    type: 'edit',
                    field: 'summary',
                    value: e.target.value,
                  });
                  show(true);
                }}
              />
            </label>
          </div>
        ) : (
          <div className="fn-diff">
            {!done && (
              <>
                <strong>Readers see · r{published.revision}</strong>
                <p>{published.title}</p>
                {working.summary !== published.summary && (
                  <p>{published.summary}</p>
                )}
              </>
            )}
            <strong>
              {done
                ? 'Published'
                : stage === 'review'
                  ? 'For review'
                  : 'Approved'}{' '}
              · r{working.revision}
            </strong>
            <p>{working.title}</p>
            <p>{working.summary}</p>
          </div>
        )}
        <div className="fn-actions">
          {editing ? (
            <>
              <button
                onClick={() => {
                  dispatch({
                    type: 'edit',
                    field: 'title',
                    value:
                      working.title === suggested ? cover.title : suggested,
                  });
                  show(true);
                }}
              >
                Try a headline
              </button>
              <button
                className="fn-primary"
                disabled={!ready(proof)}
                onClick={() => {
                  dispatch({ type: 'save' });
                  show(false);
                }}
              >
                Save draft <ArrowRight size={16} />
              </button>
            </>
          ) : done ? (
            <button
              className="fn-primary"
              onClick={() => {
                dispatch({ type: 'revise' });
                show(true);
              }}
            >
              Edit again <PencilLine size={16} />
            </button>
          ) : (
            <>
              <button
                onClick={() => {
                  dispatch({ type: 'revise' });
                  show(true);
                }}
              >
                Keep editing
              </button>
              <button
                className="fn-primary"
                onClick={() => {
                  dispatch({
                    type: stage === 'review' ? 'approve' : 'publish',
                  });
                  show(stage === 'review');
                }}
              >
                {stage === 'review' ? 'Approve draft' : 'Publish in demo'}{' '}
                <ArrowRight size={16} />
              </button>
            </>
          )}
        </div>
        {editing && (!working.title.trim() || !working.summary.trim()) && (
          <p role="alert">Both fields need text before saving.</p>
        )}
        <a className="fn-return" href="#cover">
          See {preview ? 'draft preview' : 'reader view'} ↑
        </a>
        <div className="fn-trace">
          <div>
            <strong>{activity[0]}</strong>
            <button aria-expanded={inspect} onClick={() => open(!inspect)}>
              <CodeXml size={16} />
              {inspect ? 'Hide data' : 'View data'}
            </button>
          </div>
          <p>{activity[1]}</p>
          {inspect && (
            <div className="fn-inspect">
              <strong>How the API would handle this</strong>
              <pre>{requests[stage].join('\n')}</pre>
              <p>Example routes only. This exercise makes no API calls.</p>
              <strong>Simulated revision state</strong>
              <pre>
                {JSON.stringify(
                  {
                    entry_id: cover.id,
                    model_id: cover.model,
                    published_revision: published.revision,
                    review_revision: editing || done ? null : working.revision,
                    approved_revision:
                      stage === 'approved' ? working.revision : null,
                    public: {
                      title: published.title,
                      summary: published.summary,
                    },
                    ...(done
                      ? {}
                      : {
                          [editing ? 'editor_input' : 'draft']: {
                            title: working.title,
                            summary: working.summary,
                          },
                        }),
                  },
                  null,
                  2,
                )}
              </pre>
              <p>
                The original record also links to an author and contains{' '}
                {cover.blocks} body blocks.
              </p>
              <a
                href={'/content/' + encodeURIComponent(cover.id) + '.json'}
                target="_blank"
                rel="noreferrer"
              >
                Original published JSON <ArrowUpRight size={15} />
              </a>
            </div>
          )}
        </div>
      </aside>
    </section>
  );
}
