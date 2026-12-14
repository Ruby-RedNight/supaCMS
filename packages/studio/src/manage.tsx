import { compositionContainer } from '@supacms/client/blocks';
import { siteBlockRegistry } from '@supacms/client';
import { ContainerSettings, configuredContainer, registeredContainer } from './container-settings';
import { useState, useEffect } from 'react';
import { type Hub, usePage } from './hub';
import { type Model, type Schema, errorText, text, label } from './types';
import { Modal } from './releases';
import { ChevronRight, Plus } from 'lucide-react';

import { isLayout, layoutSchema, sharedSectionsModel, isSharedField } from './layout';
// Preserve existing layout limits and custom field definitions on upgrade.
function enableLinks(schema: Schema): Schema {
  const items = schema.items;
  const old = items?.properties ?? {};
  const kind = old.kind;
  const next = {
    ...layoutSchema.items,
    ...items,
    properties: {
      ...old,
      kind: { ...kind, enum: [...(kind?.enum ?? []), 'shared'] },
      reference: layoutSchema.items.properties.reference,
    },
  };
  return { ...schema, items: next };
}
type Field = { key: string; schema: Schema; required: boolean };
function kind(s: Schema) {
  if (s.items?.['x-cms-ui']?.widget === 'registered-block') return 'Registered blocks';
  if (isSharedField(s)) return 'Shared section';
  if (s['x-cms-path']) return 'Page path';
  if (isLayout(s)) return 'Page builder';
  return s['x-cms-asset']
    ? 'Media'
    : s['x-cms-richtext']
      ? 'Rich text'
      : s['x-cms-reference']
        ? 'Reference to ' + s['x-cms-reference']
        : s['x-cms-keyed']
          ? 'Blocks'
          : label(s.type || 'custom');
}
export function Models({ hub: h, update }: { hub: Hub; update: (m: Model) => void }) {
  const [configuring, configure] = useState<Field>();
  const [edit, set] = useState<Model | null>(),
    [fields, change] = useState<Field[]>([]),
    [type, choose] = useState('string'),
    [error, fail] = useState(''),
    [busy, wait] = useState(false);
  const sources = h.models.flatMap(model =>
    Object.entries(model.schema.properties ?? {}).flatMap(([key, schema]) =>
      schema.items?.['x-cms-ui']?.widget === 'registered-block'
        ? [
            {
              name:
                (model.title || model.id) +
                ' · ' +
                (schema.title || label(key)) +
                ' · v' +
                model.version,
              schema,
            },
          ]
        : [],
    ),
  );
  sources.push({ name: 'SupaCMS · Built-in site blocks', schema: siteBlockRegistry.container() });
  sources.push({ name: 'SupaCMS · Layout and site blocks', schema: compositionContainer() });
  const available =
    type === 'custom blocks'
      ? []
      : configuring
        ? [{ name: 'Current definitions', schema: configuring.schema }]
        : sources;
  const registered = type === 'registered blocks' || type === 'custom blocks';
  const needsShared =
    fields.some(
      ({ schema }) =>
        isLayout(schema) &&
        schema.items?.properties?.reference?.['x-cms-reference'] === sharedSectionsModel.id,
    ) && !h.models.some(m => m.id === sharedSectionsModel.id);
  const writable = h.can('schema:write') && !h.actor.policy?.read_fields;
  function start(m: Model | null) {
    set(m);
    configure(undefined);
    fail('');
    choose('string');
    change(
      Object.entries(m?.schema.properties || {}).map(([key, schema]) => ({
        key,
        schema,
        required: !!m?.schema.required?.includes(key),
      })),
    );
  }
  async function save(data: FormData) {
    const id = edit?.id || String(data.get('id'));
    const schema = {
      ...(edit?.schema || { type: 'object', additionalProperties: false }),
      properties: Object.fromEntries(fields.map(f => [f.key, f.schema])),
      required: fields.filter(f => f.required).map(f => f.key),
    };
    wait(true);
    fail('');
    try {
      if (needsShared) {
        if (id === sharedSectionsModel.id)
          throw new Error('Choose a different model ID. Shared sections use this ID.');
        const shared = await h.client.raw('post', '/v1/models', {
          body: {
            ...sharedSectionsModel,
            delivery: edit?.delivery || data.get('delivery') || 'private',
          },
          idempotencyKey: crypto.randomUUID(),
        });
        update(shared);
      }
      const body = edit
        ? { expected_version: edit.version, schema }
        : {
            id,
            title: data.get('title'),
            kind: data.get('kind'),
            delivery: data.get('delivery'),
            schema,
            ui: {
              title_field:
                fields.find(
                  f =>
                    f.schema.type === 'string' &&
                    !f.schema['x-cms-asset'] &&
                    !f.schema['x-cms-reference'],
                )?.key ?? fields[0].key,
            },
          };
      const saved = await h.client.raw('post', edit ? '/v1/models/{id}/versions' : '/v1/models', {
        path: { id },
        body,
        idempotencyKey: crypto.randomUUID(),
      });
      update(saved);
      set(undefined);
    } catch (e) {
      fail(errorText(e));
    } finally {
      wait(false);
    }
  }
  return (
    <>
      <div className="heading">
        <h1>Content models</h1>
        {writable && (
          <button className="primary" onClick={() => start(null)}>
            <Plus />
            New model
          </button>
        )}
      </div>
      {h.models.map(m => (
        <button key={m.id} className="feedRow" onClick={() => start(m)}>
          <span>
            <b>{m.title || m.id}</b>
            <small>
              {m.kind} · {m.delivery} · Version {m.version}
            </small>
          </span>
          <span className="badge">{Object.keys(m.schema.properties || {}).length} fields</span>
          <ChevronRight />
        </button>
      ))}
      {edit !== undefined && (
        <Modal
          title={edit?.title || edit?.id || 'New model'}
          close={() => set(undefined)}
          busy={busy}
        >
          <form
            id="model"
            onSubmit={e => {
              e.preventDefault();
              void save(new FormData(e.currentTarget));
            }}
          >
            {!edit && (
              <>
                <label>
                  Model name
                  <input name="title" required />
                </label>
                <label>
                  Model ID
                  <input name="id" required pattern="[A-Za-z0-9][A-Za-z0-9_\\-]{0,79}" />
                </label>
                <label>
                  Kind
                  <select name="kind">
                    <option>collection</option>
                    <option>singleton</option>
                  </select>
                </label>
                <label>
                  Delivery
                  <select name="delivery">
                    <option>private</option>
                    <option>public</option>
                    <option>authenticated</option>
                  </select>
                </label>
              </>
            )}
            {needsShared && (
              <p>Saving also creates the Shared sections collection for linked content.</p>
            )}
            {fields.map(f => (
              <div key={f.key} className="fieldLine">
                <b>{f.key}</b>
                <small>
                  {kind(f.schema)}
                  {isLayout(f.schema) &&
                    f.schema.items?.properties?.reference &&
                    ' · Linking enabled'}
                  {f.required ? ' · Required' : ''}
                </small>
                {writable &&
                  isLayout(f.schema) &&
                  f.schema.items?.properties?.kind?.enum &&
                  !f.schema.items?.properties?.reference && (
                    <button
                      type="button"
                      onClick={() =>
                        change(
                          fields.map(field =>
                            field === f ? { ...f, schema: enableLinks(field.schema) } : field,
                          ),
                        )
                      }
                    >
                      Enable linked sections
                    </button>
                  )}
                {writable &&
                  f.schema['x-cms-ui']?.widget === 'block-container' &&
                  ['registered-block', 'content-block'].includes(
                    f.schema.items?.['x-cms-ui']?.widget ?? '',
                  ) &&
                  !f.schema.items?.properties?.children?.items?.properties?.children && (
                    <button
                      type="button"
                      onClick={() => {
                        configure(f);
                        choose(
                          f.schema.items?.['x-cms-ui']?.widget === 'registered-block'
                            ? 'registered blocks'
                            : 'blocks',
                        );
                        fail('');
                      }}
                    >
                      Configure {f.key}
                    </button>
                  )}
                {writable && !Object.hasOwn(edit?.schema.properties || {}, f.key) && (
                  <button type="button" onClick={() => change(fields.filter(x => x !== f))}>
                    Remove
                  </button>
                )}
              </div>
            ))}
          </form>
          {writable && (
            <form
              className="addField"
              key={configuring?.key ?? 'create'}
              onSubmit={e => {
                e.preventDefault();
                const data = new FormData(e.currentTarget),
                  key = String(data.get('key'));
                if (!configuring && fields.some(f => f.key === key)) {
                  fail('Field already exists.');
                  return;
                }
                let container: Schema | undefined;
                if (type === 'blocks' || registered) {
                  try {
                    container = registered
                      ? registeredContainer(data, key, available)
                      : configuredContainer(data, key);
                  } catch (e) {
                    fail(errorText(e));
                    return;
                  }
                }
                const schema: Schema =
                  type === 'page path'
                    ? { type: 'string', 'x-cms-path': true }
                    : type === 'page builder'
                      ? layoutSchema
                      : type === 'reference'
                        ? { type: 'string', 'x-cms-reference': String(data.get('target')) }
                        : type === 'asset'
                          ? { type: 'string', 'x-cms-asset': true }
                          : type === 'rich text'
                            ? { 'x-cms-richtext': true }
                            : (container ?? { type });
                const field = { key, schema, required: !!data.get('required') };
                change(
                  configuring ? fields.map(f => (f.key === key ? field : f)) : [...fields, field],
                );
                configure(undefined);
                e.currentTarget.reset();
                choose('string');
                fail('');
              }}
            >
              <label>
                Field ID
                <input
                  name="key"
                  readOnly={!!configuring}
                  defaultValue={configuring?.key}
                  required
                  pattern="[A-Za-z][A-Za-z0-9_]*"
                />
              </label>
              <label>
                Field type
                <select
                  disabled={!!configuring}
                  value={type}
                  onChange={e => choose(e.target.value)}
                >
                  {[
                    'string',
                    'page path',
                    'number',
                    'integer',
                    'boolean',
                    'rich text',
                    'asset',
                    'reference',
                    'blocks',
                    'custom blocks',
                    'registered blocks',
                    'page builder',
                  ].map(t => (
                    <option key={t}>{t}</option>
                  ))}
                </select>
              </label>
              {type === 'page path' && (
                <small>
                  Override the automatic URL with a path such as /about. Published pages appear in
                  the link picker.
                </small>
              )}
              {registered && (
                <ContainerSettings
                  key={type}
                  sources={available}
                  schema={configuring?.schema}
                  demo={h.demo && edit?.id === 'articles'}
                />
              )}
              {type === 'blocks' && (
                <ContainerSettings schema={configuring?.schema} demo={edit?.id === 'articles'} />
              )}
              {type === 'reference' && (
                <label>
                  Target
                  <select required name="target">
                    {h.models.map(m => (
                      <option key={m.id}>{m.id}</option>
                    ))}
                  </select>
                </label>
              )}
              <div className="commands">
                <input
                  id="required"
                  defaultChecked={configuring?.required}
                  type="checkbox"
                  name="required"
                />
                <label htmlFor="required">Required</label>
                <button>{configuring ? 'Apply rules' : 'Add field'}</button>
                {configuring && (
                  <button
                    type="button"
                    onClick={() => {
                      configure(undefined);
                      choose('string');
                      fail('');
                    }}
                  >
                    Cancel
                  </button>
                )}
              </div>
            </form>
          )}
          {edit && (
            <details>
              <summary>Current schema</summary>
              <pre>{text(edit.schema)}</pre>
            </details>
          )}
          {error && <p role="alert">{error}</p>}
          {writable && (
            <div className="dialogActions">
              {edit && <small>Existing revisions keep their original schema.</small>}
              <button
                form="model"
                disabled={
                  !!configuring || !fields.some(f => edit?.schema.properties?.[f.key] !== f.schema)
                }
                className="primary"
              >
                {edit ? 'Save new version' : 'Create model'}
              </button>
            </div>
          )}
        </Modal>
      )}
    </>
  );
}
export function SettingsPanel({ hub: h }: { hub: Hub }) {
  const [path, view] = useState(''),
    [version, refresh] = useState(0);
  return (
    <>
      <h1>Settings</h1>
      <h2>{h.actor.id}</h2>
      <p>{h.demo ? 'Temporary demo' : h.client.baseUrl.hostname}</p>
      <h3>Granted permissions</h3>
      <div className="commands">
        {h.actor.scopes.map(s => (
          <span key={s} className="badge">
            {s}
          </span>
        ))}
      </div>
      {h.actor.policy && <pre>{text(h.actor.policy)}</pre>}
      {h.can('admin') && (
        <>
          <div className="tabs">
            {[
              ['policy', 'Publishing'],
              ['credentials', 'Access'],
              ['webhooks', 'Webhooks'],
              ['audit', 'Audit log'],
            ].map(([p, title]) => (
              <button className={path === p ? 'active' : ''} key={p} onClick={() => view(p)}>
                {title}
              </button>
            ))}
          </div>
          {path === 'policy' ? (
            <Policy hub={h} />
          ) : (
            path && (
              <Records
                hub={h}
                path={path}
                key={path + version}
                reload={() => refresh(n => n + 1)}
              />
            )
          )}
        </>
      )}
    </>
  );
}
function Policy({ hub }: { hub: Hub }) {
  const [policy, set] = useState<{ version: number; require_approval: boolean }>(),
    [error, fail] = useState(''),
    [busy, wait] = useState(false);
  useEffect(() => {
    hub.client
      .raw('get', '/v1/policy')
      .then(set)
      .catch(e => fail(errorText(e)));
  }, [hub.client]);
  async function toggle() {
    if (!policy || !confirm('Change the independent approval requirement for the entire project?'))
      return;
    wait(true);
    fail('');
    try {
      set(
        await hub.client.raw('put', '/v1/policy', {
          body: { expected_version: policy.version, require_approval: !policy.require_approval },
          idempotencyKey: crypto.randomUUID(),
        }),
      );
    } catch (e) {
      fail(errorText(e));
    } finally {
      wait(false);
    }
  }
  return (
    <>
      {error && <p role="alert">{error}</p>}
      {policy && (
        <>
          <p>
            Independent approval is {policy.require_approval ? 'required' : 'optional'} for
            publication.
          </p>
          <button onClick={toggle} disabled={busy}>
            {policy.require_approval ? 'Make approval optional' : 'Require independent approval'}
          </button>
        </>
      )}
    </>
  );
}
function Records({ hub, path, reload }: { hub: Hub; path: string; reload: () => void }) {
  const [error, fail] = useState(''),
    [busy, wait] = useState(false);
  async function disable(id: string, name: string) {
    if (!confirm(name + ' “' + id + '”? This stops future access or deliveries.')) return;
    wait(true);
    fail('');
    try {
      await hub.client.raw('delete', '/v1/' + path + '/{id}', {
        path: { id },
        body: {},
        idempotencyKey: crypto.randomUUID(),
      });
      reload();
    } catch (e) {
      fail(errorText(e));
    } finally {
      wait(false);
    }
  }
  const feed = usePage<Record<string, unknown>>(hub.client, '/v1/' + path);
  return (
    <>
      {error && <p role="alert">{error}</p>}
      {feed.rows.map(r => (
        <details key={String(r.id)}>
          <summary>
            {String(r.id)} · {String(r.kind || r.action || r.url)}
          </summary>
          <pre>{text(r)}</pre>
          {path === 'credentials' && r.active === true && r.id !== hub.actor.id && (
            <button
              disabled={busy}
              className="danger"
              onClick={() => disable(String(r.id), 'Revoke access')}
            >
              Revoke access
            </button>
          )}
          {path === 'webhooks' && r.enabled === true && (
            <button
              disabled={busy}
              className="danger"
              onClick={() => disable(String(r.id), 'Disable webhook')}
            >
              Disable webhook
            </button>
          )}
        </details>
      ))}
      {feed.tail || (!feed.rows.length && <p>No records.</p>)}
    </>
  );
}
