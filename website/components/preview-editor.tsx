'use client';

import { useState } from 'react';
import { Pencil, RotateCcw, Check } from 'lucide-react';

const initial = 'A slower kind of travel';
const suggestion = 'The long way around the headland';
const views = ['Editor', 'Compare', 'Published'] as const;

// The reader and editor share no network or storage. A reload starts a fresh sample.
export function PreviewEditor() {
  const [title, edit] = useState(initial);
  const [draft, save] = useState(initial);
  const [published, publish] = useState(initial);
  const [view, select] = useState<(typeof views)[number]>('Editor');
  const [revision, setRevision] = useState(1);
  const dirty = draft !== title;
  const ready = draft !== published;
  const reading = view === 'Published';
  const status = reading
    ? 'Published version'
    : !title.trim()
      ? 'Enter a headline'
      : dirty
        ? 'Unsaved changes'
        : ready
          ? 'Saved draft'
          : 'Published';

  function reset() {
    edit(initial);
    save(initial);
    publish(initial);
    select('Editor');
    setRevision(1);
  }

  return (
    <section className="proof" aria-label="Interactive editing example">
      <div className="proof-tools">
        {views.map((name) => (
          <button
            key={name}
            aria-pressed={name === view}
            onClick={() => select(name)}
          >
            {name}
            {name === 'Published' && ' · v' + revision}
          </button>
        ))}
        <button className="reset" onClick={reset} aria-label="Reset example">
          <RotateCcw size={15} />
          <span>Reset</span>
        </button>
      </div>
      <article>
        <div className="proof-print">
          <picture>
            <img
              src="/prints/amber-coast.svg"
              alt=""
              width="800"
              height="440"
            />
          </picture>
          <span>Ridgeline</span>
        </div>
        {view === 'Compare' ? (
          <dl className="proof-diff">
            <dt>Published · v{revision}</dt>
            <dd>{published === title ? published : <del>{published}</del>}</dd>
            <dt>
              {dirty ? 'Unsaved edit' : ready ? 'Saved draft' : 'No changes'}
            </dt>
            <dd>
              {published === title ? (
                title
              ) : (
                <ins>{title || 'Empty headline'}</ins>
              )}
            </dd>
          </dl>
        ) : (
          <div className="proof-copy">
            {reading ? (
              <h2>{published}</h2>
            ) : (
              <label>
                <span>
                  <Pencil size={14} />
                  Edit the headline
                </span>
                <textarea
                  aria-label="Story headline"
                  rows={2}
                  maxLength={64}
                  value={title}
                  onChange={(event) =>
                    edit(event.target.value.replace(/[\r\n]/g, ''))
                  }
                />
              </label>
            )}
            <p>
              The old road still follows the sea. We took the long way around
              the headland.
            </p>
          </div>
        )}
      </article>
      {view === 'Editor' && (
        <div className="proposal">
          <span>Suggested edit</span>
          <button
            disabled={title === suggestion}
            onClick={() => edit(suggestion)}
          >
            {title === suggestion ? (
              <>
                <Check size={16} /> Applied
              </>
            ) : (
              'Use headline'
            )}
          </button>
          <p>“{suggestion}”</p>
        </div>
      )}
      <div className="proof-actions">
        <output>{status}</output>
        {view !== 'Editor' && (
          <button onClick={() => select('Editor')}>Back to editor</button>
        )}
        {!reading && (
          <>
            <button
              disabled={!dirty || !title.trim()}
              onClick={() => save(title)}
            >
              Save draft
            </button>
            <button
              className="publish"
              disabled={dirty || !ready}
              onClick={() => {
                publish(draft);
                setRevision(revision + 1);
                select('Published');
              }}
            >
              Publish
            </button>
          </>
        )}
      </div>
    </section>
  );
}
