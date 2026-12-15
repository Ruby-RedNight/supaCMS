'use client';
import { useId, useRef, useState } from 'react';
import { slideIndex, slideshowData, type Slideshow } from '@/lib/slideshow';
export function SlideDeck({
  data,
  label = 'Published slideshow',
}: {
  data: Slideshow;
  label?: string;
}) {
  const [index, setIndex] = useState(0),
    id = useId();
  const i = Math.min(index, data.slides.length - 1),
    slide = data.slides[i];
  const selectors = useRef<(HTMLButtonElement | null)[]>([]);
  function navigate(event: React.KeyboardEvent<HTMLButtonElement>) {
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
    event.preventDefault();
    const target = slideIndex(
      i,
      event.key === 'ArrowRight' ? 1 : -1,
      data.slides.length,
    );
    setIndex(target);
    selectors.current[target]?.focus();
  }
  return (
    <section
      className="slide-deck"
      aria-label={label}
      aria-roledescription="carousel"
    >
      <div
        id={id}
        className={'slide-panel slide-' + slide.theme}
        aria-live="polite"
        aria-atomic="true"
      >
        <span className="mono-label">
          {String(i + 1).padStart(2, '0')} /{' '}
          {String(data.slides.length).padStart(2, '0')}
        </span>
        <h2>{slide.title}</h2>
        <p>{slide.body}</p>
        <span className="slide-key">slide / {slide._key}</span>
      </div>
      <div className="slide-controls">
        <button
          onClick={() => setIndex(slideIndex(i, -1, data.slides.length))}
          disabled={i === 0}
          aria-controls={id}
          onKeyDown={navigate}
        >
          ← Previous
        </button>
        <div>
          {data.slides.map((s, n) => (
            <button
              key={s._key}
              ref={(button) => {
                selectors.current[n] = button;
              }}
              aria-label={`Show slide ${n + 1}: ${s.title}`}
              aria-current={i === n ? 'step' : undefined}
              aria-controls={id}
              onKeyDown={navigate}
              onClick={() => setIndex(n)}
            >
              {n + 1}
            </button>
          ))}
        </div>
        <button
          onClick={() => setIndex(slideIndex(i, 1, data.slides.length))}
          disabled={i === data.slides.length - 1}
          aria-controls={id}
          onKeyDown={navigate}
        >
          Next →
        </button>
      </div>
    </section>
  );
}
type Revision = { revision: number; data: Slideshow };
type Review = { valid: boolean };
type RequestLog = { request: unknown; status: number; response: unknown };
type ApiFailure = { error?: { message?: string } };
export function SlideshowLab({ initial }: { initial: Slideshow }) {
  const [entry, setEntry] = useState(''),
    [editing, setEditing] = useState<Slideshow>(structuredClone(initial)),
    [selected, setSelected] = useState(0),
    [saved, setSaved] = useState<Revision | null>(null),
    [live, setLive] = useState<Revision | null>(null),
    [history, setHistory] = useState<Revision[]>([]),
    [preview, setPreview] = useState<Revision | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [last, setLast] = useState<RequestLog | null>(null),
    [report, setReport] = useState<Review | null>(null);
  const keys = useRef(new Map<string, string>());
  const unsaved =
    !saved || JSON.stringify(editing) !== JSON.stringify(saved.data);
  const slide = editing.slides[selected];
  async function call<T = unknown>(
    method: string,
    path: string,
    body?: unknown,
  ): Promise<T> {
    const fingerprint = JSON.stringify({ method, path, body });
    if (!keys.current.has(fingerprint))
      keys.current.set(fingerprint, crypto.randomUUID());
    const request = {
      method,
      path,
      body,
      idempotency_key: keys.current.get(fingerprint),
    };
    const r = await fetch('/api/demo', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(request),
    });
    const data = (await r.json()) as T & ApiFailure;
    setLast({ request, status: r.status, response: data });
    if (!r.ok) throw Error(data.error?.message ?? 'CMS request failed');
    return data;
  }
  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Request failed');
    } finally {
      setBusy(false);
    }
  }
  function change(data: Slideshow) {
    setEditing(data);
    setReport(null);
  }
  function edit(field: string, value: string) {
    change({
      ...editing,
      slides: editing.slides.map((s, i) =>
        i === selected ? { ...s, [field]: value } : s,
      ),
    });
  }
  function move(delta: number) {
    const target = slideIndex(selected, delta, editing.slides.length);
    const slides = [...editing.slides];
    [slides[selected], slides[target]] = [slides[target], slides[selected]];
    change({ ...editing, slides });
    setSelected(target);
  }
  async function start() {
    const r = await fetch('/api/playground/session', { method: 'POST' });
    const d = (await r.json()) as ApiFailure & { entry: string };
    if (!r.ok) throw Error(d.error?.message ?? 'Workspace unavailable');
    setEntry(d.entry);
  }
  async function save() {
    slideshowData(editing);
    const fingerprint = JSON.stringify({
      entry,
      revision: saved?.revision,
      data: editing,
    });
    if (!keys.current.has('proposal:' + fingerprint))
      keys.current.set(
        'proposal:' + fingerprint,
        'deck-' + crypto.randomUUID(),
      );
    const id = keys.current.get('proposal:' + fingerprint)!;
    const operation = saved
      ? {
          action: 'entry.replace',
          entry,
          expected_revision: saved.revision,
          data: editing,
        }
      : { action: 'entry.create', entry, model: 'slideshow', data: editing };
    await call('POST', '/v1/changesets', { id, operations: [operation] });
    const review = await call<Review>('GET', `/v1/changesets/${id}/review`);
    setReport(review);
    if (!review.valid)
      throw Error('Validation failed. Inspect the report below.');
    await call('POST', `/v1/changesets/${id}/commit`, {});
    const record = await call<Revision>('GET', '/v1/entries/' + entry);
    slideshowData(record.data);
    setSaved(record);
    setPreview(record);
    setHistory((h) =>
      h.some((r) => r.revision === record.revision) ? h : [...h, record],
    );
  }
  async function publish() {
    if (!saved) return;
    await call('POST', `/v1/entries/${entry}/publish`, {
      revision: saved.revision,
      expected_published_revision: live?.revision ?? null,
    });
    const published = await call<Revision>('GET', '/v1/content/' + entry);
    slideshowData(published.data);
    setLive(published);
  }
  return (
    <section className="slideshow-lab" id="make-your-own">
      <p className="mono-label">
        A CUSTOM CONTENT TYPE / THROUGH ITS LIFECYCLE
      </p>
      <h2>Change the content. Watch the presentation change.</h2>
      <p>
        Edit a slide, add another, or change their order. The canvas renders
        your unsaved work immediately. Save a draft to create a CMS revision,
        then publish it to update a separate, read-only presentation.
      </p>
      {!entry ? (
        <button
          className="run-request"
          disabled={busy}
          onClick={() => run(start)}
        >
          Create my working copy →
        </button>
      ) : (
        <>
          <div className="deck-stages">
            <span>Editing {unsaved ? '· unsaved changes' : '· saved'}</span>
            <span>
              Draft {saved ? '· revision ' + saved.revision : '· not saved'}
            </span>
            <span>
              Published {live ? '· revision ' + live.revision : '· not live'}
            </span>
          </div>
          <div className="deck-workbench">
            <div className="deck-editor">
              <label htmlFor="deck-title">Presentation title</label>
              <input
                id="deck-title"
                value={editing.title}
                maxLength={120}
                disabled={busy}
                onChange={(e) => change({ ...editing, title: e.target.value })}
              />
              <label htmlFor="selected-slide">Slide</label>
              <select
                id="selected-slide"
                value={selected}
                disabled={busy}
                onChange={(e) => setSelected(Number(e.target.value))}
              >
                {editing.slides.map((s, i) => (
                  <option key={s._key} value={i}>
                    {i + 1}. {s.title}
                  </option>
                ))}
              </select>
              <label htmlFor="slide-title">Heading</label>
              <input
                id="slide-title"
                value={slide.title}
                maxLength={100}
                disabled={busy}
                onChange={(e) => edit('title', e.target.value)}
              />
              <label htmlFor="slide-body">Body</label>
              <textarea
                id="slide-body"
                value={slide.body}
                maxLength={700}
                disabled={busy}
                onChange={(e) => edit('body', e.target.value)}
              />
              <fieldset>
                <legend>Appearance</legend>
                {(['forest', 'mint', 'ink'] as const).map((t) => (
                  <label key={t}>
                    <input
                      type="radio"
                      name="slide-theme"
                      checked={slide.theme === t}
                      disabled={busy}
                      onChange={() => edit('theme', t)}
                    />
                    {t}
                  </label>
                ))}
              </fieldset>
              <div className="recipe-list">
                <button
                  disabled={busy || selected === 0}
                  onClick={() => move(-1)}
                >
                  Move earlier
                </button>
                <button
                  disabled={busy || selected === editing.slides.length - 1}
                  onClick={() => move(1)}
                >
                  Move later
                </button>
                <button
                  disabled={busy || editing.slides.length >= 12}
                  onClick={() => {
                    change({
                      ...editing,
                      slides: [
                        ...editing.slides,
                        {
                          _key: crypto.randomUUID(),
                          title: 'A new idea',
                          body: 'Write the next part of your story.',
                          theme: 'mint',
                        },
                      ],
                    });
                    setSelected(editing.slides.length);
                  }}
                >
                  Add slide
                </button>
                <button
                  disabled={busy || editing.slides.length === 1}
                  onClick={() => {
                    change({
                      ...editing,
                      slides: editing.slides.filter((_, i) => i !== selected),
                    });
                    setSelected(Math.max(0, selected - 1));
                  }}
                >
                  Remove slide
                </button>
              </div>
              <p className="small">
                Stable key: {slide._key}. Moving a slide preserves its identity.
              </p>
            </div>
            <div className="deck-canvas">
              <p className="mono-label">LIVE CANVAS · UNSAVED EDITOR CONTENT</p>
              <SlideDeck
                key={selected}
                data={{ ...editing, slides: [slide] }}
                label="Selected slide canvas"
              />
            </div>
          </div>
          <div className="recipe-list">
            <button disabled={busy || !unsaved} onClick={() => run(save)}>
              Save new draft revision
            </button>
            <button
              disabled={
                busy || !saved || unsaved || live?.revision === saved.revision
              }
              onClick={() => run(publish)}
            >
              Publish saved revision
            </button>
          </div>
          {live && (
            <p>
              <a
                className="journal-cta"
                href={`/demo/presentations/${entry}`}
                target="_blank"
                rel="noreferrer"
              >
                Open the published presentation ↗
              </a>
            </p>
          )}
          {saved && preview && (
            <div className="deck-versions">
              <div>
                <p className="mono-label">SAVED DRAFT / SESSION HISTORY</p>
                <div className="recipe-list">
                  {history.map((r) => (
                    <button
                      key={r.revision}
                      aria-pressed={preview?.revision === r.revision}
                      onClick={() => setPreview(r)}
                    >
                      Revision {r.revision}
                    </button>
                  ))}
                </div>
                <SlideDeck
                  key={'draft-' + preview.revision}
                  data={preview.data}
                  label={'Saved draft revision ' + preview.revision}
                />
              </div>
              <div>
                <p className="mono-label">
                  PUBLIC DELIVERY {live ? ' / REVISION ' + live.revision : ''}
                </p>
                {live ? (
                  <SlideDeck
                    key={'live-' + live.revision}
                    data={live.data}
                    label="Published presentation"
                  />
                ) : (
                  <p className="fn-empty">
                    Nothing is public yet. Saving a draft does not publish it.
                  </p>
                )}
              </div>
            </div>
          )}
        </>
      )}
      {busy && <output>Saving through supaCMS…</output>}
      {error && (
        <p role="alert" className="status-error">
          {error}
        </p>
      )}
      {report && (
        <details className="fn-inspector">
          <summary>Proposal, validation, and field diff</summary>
          <pre>{JSON.stringify(report, null, 2)}</pre>
        </details>
      )}
      {last && (
        <details className="fn-inspector">
          <summary>Last CMS request · HTTP {last.status}</summary>
          <pre>{JSON.stringify(last, null, 2)}</pre>
        </details>
      )}
      <p className="small">
        Your isolated workspace expires after one hour. Published records
        remain. This example changes entries within a content type; schema
        changes create separate model versions.
      </p>
    </section>
  );
}
