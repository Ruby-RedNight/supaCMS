'use client';
import Link from '@/components/site-link';
import { useState } from 'react';
import {
  type ApiSchema,
  operations,
  resolveSchema,
  schemaExample,
  requestCode,
} from '@/lib/docs/reference';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
function Schema({ schema, depth = 0 }: { schema: ApiSchema; depth?: number }) {
  const s = resolveSchema(schema);
  if (depth > 5) return <pre>{JSON.stringify(s, null, 2)}</pre>;
  if (s.oneOf || s.anyOf)
    return (
      <div>
        {(s.oneOf ?? s.anyOf ?? []).map((v, i) => (
          <details key={i}>
            <summary>Alternative {i + 1}</summary>
            <Schema schema={v} depth={depth + 1} />
          </details>
        ))}
      </div>
    );
  if (s.items)
    return (
      <div>
        <small>Array of</small>
        <Schema schema={s.items} depth={depth + 1} />
      </div>
    );
  if (s.properties)
    return (
      <div className="schema-fields">
        {Object.entries(s.properties).map(([name, raw]) => {
          const v = resolveSchema(raw);
          return (
            <div key={name} className="schema-field">
              <div>
                <code>{name}</code>{' '}
                <span>
                  {Array.isArray(v.type)
                    ? v.type.join(' | ')
                    : (v.type ?? (v.oneOf ? 'union' : 'value'))}
                </span>{' '}
                {s.required?.includes(name) && <b>required</b>}
              </div>
              {v.description && <p>{v.description}</p>}
              {v.enum && (
                <p>
                  Allowed: {v.enum.map((x) => JSON.stringify(x)).join(', ')}
                </p>
              )}
              {v.const !== undefined && <p>Value: {JSON.stringify(v.const)}</p>}
              {(v.minimum !== undefined || v.maximum !== undefined) && (
                <p>
                  Range: {v.minimum ?? 'unbounded'} – {v.maximum ?? 'unbounded'}
                </p>
              )}
              {(v.properties || v.items || v.oneOf || v.anyOf) && (
                <details>
                  <summary>Nested schema</summary>
                  <Schema schema={v} depth={depth + 1} />
                </details>
              )}
            </div>
          );
        })}
        {s.additionalProperties === false && (
          <small>Unknown fields are rejected.</small>
        )}
      </div>
    );
  return <pre>{JSON.stringify(s, null, 2)}</pre>;
}
export function ApiReference() {
  const [search, setSearch] = useState(''),
    [selected, setSelected] = useState('post__v1_content_query'),
    [body, setBody] = useState<string | null>(null),
    [copied, setCopied] = useState(false);
  const filtered = operations.filter((op) =>
    (op.path + ' ' + op.summary + ' ' + op['x-required-scope'])
      .toLowerCase()
      .includes(search.toLowerCase()),
  );
  const op =
    operations.find((op) => op.operationId === selected) ?? operations[0];
  const schema = op.requestBody?.content['application/json']?.schema;
  const current =
    body ?? (schema ? JSON.stringify(schemaExample(schema), null, 2) : '');
  return (
    <>
      <div className="reference-search">
        <label htmlFor="endpoint-search">Find an endpoint</label>
        <input
          id="endpoint-search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search paths, descriptions, or scopes…"
        />
        <span>
          {filtered.length} of {operations.length} operations
        </span>
      </div>
      <div className="reference-workspace">
        <div className="endpoint-list">
          {filtered.length ? (
            filtered.map((item) => (
              <button
                key={item.operationId}
                aria-pressed={item.operationId === op.operationId}
                onClick={() => {
                  setSelected(item.operationId);
                  setBody(null);
                }}
              >
                <b className={'method ' + item.method.toLowerCase()}>
                  {item.method}
                </b>
                <code>{item.path}</code>
              </button>
            ))
          ) : (
            <p>No endpoints match. Try “entries” or “publish”.</p>
          )}
        </div>
        <article className="endpoint-detail">
          <div className="endpoint-title">
            <span className={'method ' + op.method.toLowerCase()}>
              {op.method}
            </span>
            <h2>{op.path}</h2>
          </div>
          <p>{op.summary}</p>
          <div className="endpoint-badges">
            <span>
              {op.security?.length ? 'Bearer token' : 'Public • no token'}
            </span>
            {op['x-required-scope'] && (
              <span>Scope: {op['x-required-scope']}</span>
            )}
            <span>
              {op['x-read-only'] || op.method === 'GET'
                ? 'Read operation'
                : 'Mutation'}
            </span>
          </div>
          {op.security?.some((s) => s.previewToken) && (
            <p className="docs-notice">
              Use a preview token here, not a management token.
            </p>
          )}
          <h3>Parameters & headers</h3>
          {op.parameters.length ? (
            <div className="schema-fields">
              {op.parameters.map((p) => (
                <div className="schema-field" key={p.in + p.name}>
                  <code>{p.name}</code>{' '}
                  <span>
                    {p.in} · {p.schema.type} ·{' '}
                    {p.required ? 'required' : 'optional'}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <p>No path, query, or idempotency parameters.</p>
          )}
          {schema && (
            <>
              <h3>Request body</h3>
              <Schema schema={schema} />
              <label htmlFor="reference-body">
                Example body — edit for your deployment
              </label>
              <textarea
                id="reference-body"
                value={current}
                onChange={(e) => setBody(e.target.value)}
                spellCheck={false}
              />
              <p className="small">
                Generated skeleton from the contract. Replace IDs and content
                fields with your model’s schema. This reference never sends your
                credentials.
              </p>
            </>
          )}
          <Tabs defaultValue="curl">
            <TabsList>
              <TabsTrigger value="curl">cURL</TabsTrigger>
              <TabsTrigger value="fetch">JavaScript</TabsTrigger>
            </TabsList>
            {['curl', 'fetch'].map((lang) => (
              <TabsContent value={lang} key={lang}>
                <div className="docs-code">
                  <button
                    className="copy-code"
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(
                          requestCode(op, current, lang),
                        );
                        setCopied(true);
                        setTimeout(() => setCopied(false), 2000);
                      } catch {
                        setCopied(false);
                      }
                    }}
                  >
                    {copied ? 'Copied' : 'Copy request'}
                  </button>
                  <pre>
                    <code>{requestCode(op, current, lang)}</code>
                  </pre>
                </div>
              </TabsContent>
            ))}
          </Tabs>
          <h3>200 response</h3>
          <Schema
            schema={op.responses['200'].content['application/json'].schema}
          />
          <details>
            <summary>Raw operation contract</summary>
            <pre>{JSON.stringify(op, null, 2)}</pre>
          </details>
          <p>
            Failures use <code>{'{error: {code, message, details?}}'}</code>.{' '}
            <Link href="/docs/errors">Read status and retry rules →</Link>
          </p>
        </article>
      </div>
    </>
  );
}
