'use client';
import { useState } from 'react';
import { demoRecipes } from '@/lib/docs/demo-api';
type Recipe = {
  title: string;
  method: string;
  path: string;
  body?: unknown;
  write?: boolean;
  explanation?: string;
};
export function Playground() {
  const [recipe, setRecipe] = useState<Recipe>(demoRecipes[0]),
    [request, setRequest] = useState(
      JSON.stringify(
        {
          method: demoRecipes[0].method,
          path: demoRecipes[0].path,
          body: demoRecipes[0].body,
        },
        null,
        2,
      ),
    ),
    [response, setResponse] = useState(
      'Run a request to see the real API response.',
    ),
    [status, setStatus] = useState<number | null>(null),
    [elapsed, setElapsed] = useState(0),
    [busy, setBusy] = useState(false),
    [entry, setEntry] = useState('');
  const choose = (r: Recipe) => {
    setRecipe(r);
    setRequest(
      JSON.stringify(
        {
          method: r.method,
          path: r.path,
          ...(r.body ? { body: r.body } : {}),
          ...(r.write ? { idempotency_key: crypto.randomUUID() } : {}),
        },
        null,
        2,
      ),
    );
    setStatus(null);
  };
  async function run() {
    setBusy(true);
    setStatus(null);
    const start = performance.now();
    try {
      const input = JSON.parse(request);
      const r = await fetch('/api/demo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      });
      setStatus(r.status);
      setResponse(JSON.stringify(await r.json(), null, 2));
    } catch (e) {
      setResponse(e instanceof Error ? e.message : 'Request failed');
    } finally {
      setElapsed(Math.round(performance.now() - start));
      setBusy(false);
    }
  }
  async function workspace() {
    setBusy(true);
    try {
      const r = await fetch('/api/playground/session', { method: 'POST' });
      const data = (await r.json()) as {
        entry: string;
        error?: { message: string };
      };
      if (!r.ok) throw new Error(data.error?.message);
      setEntry(data.entry);
      choose({
        title: 'Create your draft',
        method: 'POST',
        path: '/v1/entries',
        write: true,
        body: {
          id: data.entry,
          model: 'playground-page',
          data: {
            title: 'My first real CMS draft',
            body: 'Written through the supaCMS API.',
          },
        },
      });
    } catch (e) {
      setResponse(String(e));
    } finally {
      setBusy(false);
    }
  }
  const writes = entry
    ? [
        {
          title: '1. Create draft',
          method: 'POST',
          path: '/v1/entries',
          write: true,
          body: {
            id: entry,
            model: 'playground-page',
            data: {
              title: 'My first real CMS draft',
              body: 'Written through the API.',
            },
          },
        },
        { title: '2. Read draft', method: 'GET', path: '/v1/entries/' + entry },
        {
          title: '3. Patch title',
          method: 'PATCH',
          path: '/v1/entries/' + entry,
          write: true,
          body: {
            expected_revision: 1,
            operations: [
              { op: 'set', path: '/title', value: 'An improved title' },
            ],
          },
        },
        {
          title: '4. Publish revision 2',
          method: 'POST',
          path: '/v1/entries/' + entry + '/publish',
          write: true,
          body: { revision: 2, expected_published_revision: null },
        },
        {
          title: '5. Read published',
          method: 'GET',
          path: '/v1/content/' + entry,
        },
      ]
    : [];
  return (
    <>
      <div className="docs-notice">
        <strong>Real supaCMS → local Supabase PostgreSQL.</strong> Requests go
        through the website’s server to the running CMS. Writes persist as
        revisions. No simulated responses or snapshot fallback. Workspaces
        expire after one hour; published test content remains available.
      </div>
      <div className="recipe-list">
        {demoRecipes.map((r) => (
          <button key={r.id} onClick={() => choose(r)} disabled={busy}>
            {r.title}
          </button>
        ))}
        <button onClick={workspace} disabled={busy}>
          Start a live writing workspace
        </button>
      </div>
      {writes.length > 0 && (
        <div className="recipe-list">
          {writes.map((r) => (
            <button key={r.title} onClick={() => choose(r)} disabled={busy}>
              {r.title}
            </button>
          ))}
        </div>
      )}
      <div className="playground-grid">
        <div>
          <h2>{recipe.title}</h2>
          <p>
            {recipe.explanation ??
              'Run these steps in order. Inspect revision numbers before retrying an edit.'}
          </p>
          <label htmlFor="live-request">Editable request envelope</label>
          <textarea
            id="live-request"
            value={request}
            onChange={(e) => setRequest(e.target.value)}
            spellCheck={false}
          />
          <button className="run-request" onClick={run} disabled={busy}>
            {busy ? 'Calling the CMS…' : 'Run request →'}
          </button>
          <p className="small">
            The envelope chooses the method, path, JSON body, and idempotency
            key. The server adds your scoped credential; it never appears in
            browser JavaScript.
          </p>
        </div>
        <div aria-live="polite">
          <h2>
            Response{' '}
            {status && (
              <span
                className={status < 400 ? 'status-success' : 'status-error'}
              >
                {status} · {elapsed} ms
              </span>
            )}
          </h2>
          <pre className="live-response">{response}</pre>
        </div>
      </div>
    </>
  );
}
