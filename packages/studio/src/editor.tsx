import { CanonicalSection, PageBuilder, invalidLayout } from './builder';
import { isLayout, isSharedField, sharedSectionsModel } from './layout';
import { refreshShared } from './shared';
import { LiveProvider, useLiveEntry } from './live';
import { Versions } from './versions';
import { Inspector } from './inspector';
import { Discussion, Collaboration, Presence, FieldComments } from './discussion';
import { Localization } from './localization';
import { ResolveDraft, useAutosavePreference, pendingEdits, type Edits } from './autosave';
import { Picker, Blocks } from './fields';
import { Modal } from './releases';
import { useEffect, useState, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { CMSApiError, type SupaCMS } from '@supacms/client';
import { fieldSource, type FieldSource } from '@supacms/client/preview';
import {
  Check,
  MessageSquare,
  Languages,
  History,
  LayoutTemplate,
  FilePenLine,
  GitCompareArrows,
  ChevronDown,
  Eye,
  RefreshCw,
} from 'lucide-react';
import { Preview } from './preview';
import {
  type Actor,
  type Schema,
  type Item,
  type Model,
  type Data,
  text,
  label,
  errorText,
  statuses,
  headline,
} from './types';

import type { Intent } from './releases';
type Props = {
  token?: string;
  visual: boolean;
  stage: (intent: Intent) => void;
  switching: boolean;
  item: Item;
  model: Model;
  client: SupaCMS;
  actor: Actor;
  demo: boolean;
  can: (s: string) => boolean;
  onSaved: (e: Item, inPlace?: boolean) => void;
  openEntry: (id: string) => void;
  onDirty: (v: boolean) => void;
  onWriting: (v: boolean) => void;
  reload: () => void;
};

const pointer = (key: string) => fieldSource('', key).field;
const controlId = (key: string) => 'field-' + pointer(key);
function complex(schema: Schema) {
  return !['boolean', 'number', 'integer', 'string'].includes(schema.type ?? '');
}
function decode(schema: Schema, value: string) {
  if (schema.enum) return schema.enum.find(v => text(v) === value);
  if (schema.type === 'boolean') return value === 'true';
  if (schema.type === 'number' || schema.type === 'integer') return Number(value);
  if (complex(schema)) return JSON.parse(value);
  return value;
}
function Field({
  builder,
  client,
  can,
  name,
  schema,
  value,
  required,
  change,
  focus,
  disabled,
}: {
  client: SupaCMS;
  builder?: { model: string; entry: string; active?: string; activate: (id: string) => void };
  can: Props['can'];
  name: string;
  schema: Schema;
  value: string;
  required: boolean;
  change: (v: string) => void;
  focus: () => void;
  disabled: boolean;
}) {
  const common = {
    id: controlId(name),
    disabled,
    value,
    required,
    onFocus: focus,
    onChange: (e: { target: { value: string } }) => change(e.target.value),
  };
  const special = { client, can, schema, value, change, id: common.id, disabled, focus };
  const blocks =
    isSharedField(schema) ||
    schema['x-cms-richtext'] ||
    (schema['x-cms-keyed'] && (schema.items?.type === 'object' || !!schema.items?.properties));
  const options = schema.enum ?? (schema.type === 'boolean' ? [true, false] : null);
  const numeric = ['integer', 'number'].includes(schema.type ?? '');
  const multiline =
    complex(schema) ||
    (!numeric &&
      ((schema.maxLength ?? 0) > 150 || /summary|description|body|biography|excerpt/i.test(name)));
  return (
    <div className="field">
      <label htmlFor={common.id}>
        {schema.title || label(name)}
        {required && <em> *</em>}
        {!!schema.maxLength && !options && (
          <small>
            {value.length} / {schema.maxLength}
          </small>
        )}
      </label>
      {isSharedField(schema) ? (
        <CanonicalSection {...special} />
      ) : builder ? (
        <PageBuilder {...special} {...builder} name={name} />
      ) : schema['x-cms-reference'] || (schema['x-cms-asset'] && can('asset:read')) ? (
        <Picker {...special} />
      ) : blocks ? (
        <Blocks {...special} />
      ) : options ? (
        <select {...common}>
          <option value="">Choose…</option>
          {options.map(o => (
            <option key={text(o)} value={text(o)}>
              {text(o)}
            </option>
          ))}
        </select>
      ) : multiline ? (
        <textarea
          {...common}
          className={complex(schema) ? 'json' : ''}
          rows={complex(schema) || name === 'body' ? 9 : 3}
          maxLength={schema.maxLength}
          minLength={schema.minLength}
        />
      ) : (
        <input
          {...common}
          type={numeric ? 'number' : 'text'}
          min={schema.minimum}
          max={schema.maximum}
          step={schema.type === 'integer' ? 1 : 'any'}
          maxLength={schema.maxLength}
          minLength={schema.minLength}
        />
      )}
      {(schema.description || (!blocks && complex(schema))) && (
        <small>
          {schema.description} {!blocks && complex(schema) && 'Edit as JSON.'}
        </small>
      )}
      <FieldComments name={name} />
    </div>
  );
}

export function Editor({
  token,
  visual,
  stage,
  switching,
  item,
  model,
  client,
  actor,
  demo,
  can,
  onSaved,
  openEntry,
  onDirty,
  onWriting,
  reload,
}: Props) {
  const [edits, setEdits] = useState<Edits>({});
  const latestEdits = useRef(edits);
  const writing = useRef(false);
  const autosave = useAutosavePreference(client, actor.id);
  const [automatic, saving] = useState(false);
  const [paused, pause] = useState(false);
  const [resolving, resolve] = useState(false);
  const [composing, compose] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  function replaceEdits(next: Edits) {
    latestEdits.current = next;
    setEdits(next);
    onDirty(Object.keys(next).length > 0);
  }
  const [tab, setTab] = useState(() =>
      item.id && new URLSearchParams(location.hash.slice(1)).has('discussion')
        ? 'Discussion'
        : 'Fields',
    ),
    [showPreview, setShowPreview] = useState(visual);
  const [focus, setFocus] = useState(''),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const [published, setPublished] = useState<Data | null>(null);
  async function viewPublished() {
    setBusy(true);
    setError('');
    try {
      const version: Item = await client.raw('get', '/v1/entries/{id}/revisions/{revision}', {
        path: { id: item.id, revision: String(item.published_revision) },
      });
      setPublished(version.data);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  const [conflict, setConflict] = useState(false);
  const properties = model.schema.properties ?? {};
  const order = model.ui.field_order ?? [model.ui.title_field || 'title'];
  const keys = Object.keys(properties).sort((a, b) => {
    const rank = (k: string) =>
      Array.isArray(order) && order.includes(k) ? order.indexOf(k) : Infinity;
    return rank(a) - rank(b);
  });
  const layouts = keys.filter(k => isLayout(properties[k]));
  const richKeys = keys.filter(k => properties[k]['x-cms-richtext']);
  const [section, selectSection] = useState<{ name: string; id: string }>();
  const writable = can('content:write') && item.status !== 'archived';
  const sync = useLiveEntry({
    client,
    token,
    item,
    model,
    actor: actor.id,
    autosave: autosave.enabled && !paused && tab === 'Fields' && !switching && !composing,
    enabled:
      writable &&
      !conflict &&
      can('content:read') &&
      !actor.policy?.read_fields &&
      !actor.policy?.write_fields,
    pending: () => latestEdits.current,
    apply: (next, saved) => {
      replaceEdits(next);
      if (saved) onSaved(saved, true);
    },
  });
  const dirty = Object.keys(edits).length > 0;
  const data: Data = { ...item.data };
  const invalid: string[] = [];
  for (const [key, value] of Object.entries(edits)) {
    if (
      value === '' &&
      (properties[key].type !== 'string' ||
        properties[key]['x-cms-reference'] ||
        properties[key]['x-cms-asset'] ||
        properties[key].enum)
    ) {
      delete data[key];
      continue;
    }
    try {
      data[key] = decode(properties[key], value);
    } catch {
      invalid.push(key);
    }
  }
  const malformed = keys.filter(k =>
    isLayout(properties[k])
      ? invalidLayout(data[k])
      : isSharedField(properties[k]) && invalidLayout([data[k]]),
  );
  const blocked = invalid.length + malformed.length;
  const disabled = (k: string) =>
    (busy && !automatic) ||
    !writable ||
    (!can('admin') && !!actor.policy?.write_fields && !actor.policy.write_fields.includes(k));
  function change(key: string, value: string) {
    if (sync.change(key, value)) {
      if (paused && !conflict) {
        pause(false);
        setError('');
      }
      return;
    }
    const next = { ...latestEdits.current, [key]: value };
    if (value === text(item.data[key])) delete next[key];
    replaceEdits(next);
    if (paused && !conflict) {
      pause(false);
      setError('');
    }
  }
  function inspect(source: FieldSource) {
    if (!source || source.entry !== item.id || typeof source.field !== 'string') return;
    const key =
      keys.find(k => source.field === pointer(k)) ??
      keys.find(k => source.field.startsWith(pointer(k) + '/'));
    if (!key) {
      setError('This field is unavailable in the current model.');
      return;
    }
    setTab('Fields');
    setShowPreview(false);
    setFocus(key);
    if (isLayout(properties[key])) {
      const idx = Number(source.field.slice(pointer(key).length + 1).split('/')[0]);
      const rows = data[key];
      selectSection({ name: key, id: Array.isArray(rows) ? rows[idx]?._key || '' : '' });
    }
    requestAnimationFrame(() => {
      const el = document.getElementById(controlId(key));
      el?.focus({ preventScroll: true });
      const target = el?.querySelector('.sectionCard[data-active=true]') || el;
      target?.scrollIntoView({ block: 'center' });
    });
  }
  const inspectLatest = useRef(inspect);
  inspectLatest.current = inspect;
  useEffect(() => {
    const hash = new URLSearchParams(location.hash.slice(1));
    if (hash.get('entry') === item.id && hash.get('field'))
      inspect({ entry: item.id, field: hash.get('field')! });
    const handle = (e: Event) => inspectLatest.current((e as CustomEvent<FieldSource>).detail);
    document.addEventListener('supacms:inspect', handle);
    return () => document.removeEventListener('supacms:inspect', handle);
  }, [item.id]);

  // A site preview can save a draft while this tab is in the background.
  // Never replace a form that the editor has started changing in the meantime.
  useEffect(() => {
    if (!item.id || dirty || busy || switching || conflict || tab !== 'Fields') return;
    const controller = new AbortController();
    const refreshOnFocus = async () => {
      if (document.querySelector('dialog[open]')) return;
      try {
        const current: Item = await client.raw('get', '/v1/entries/{id}', {
          path: { id: item.id },
          signal: controller.signal,
        });
        if (
          controller.signal.aborted ||
          writing.current ||
          Object.keys(latestEdits.current).length ||
          document.querySelector('dialog[open]')
        )
          return;
        if (
          current.revision !== item.revision ||
          current.published_revision !== item.published_revision ||
          current.status !== item.status
        )
          onSaved(current, true);
      } catch {
        // This is opportunistic. Explicit reload and save report connection and revision errors.
      }
    };
    window.addEventListener('focus', refreshOnFocus);
    return () => {
      controller.abort();
      window.removeEventListener('focus', refreshOnFocus);
    };
  }, [item, client, busy, dirty, switching, conflict, tab, onSaved]);
  useEffect(() => {
    if (
      !autosave.enabled ||
      !sync.leader ||
      !writable ||
      !item.id ||
      busy ||
      switching ||
      !dirty ||
      blocked ||
      tab !== 'Fields' ||
      conflict ||
      resolving ||
      paused ||
      composing
    )
      return;
    const timer = window.setTimeout(() => {
      if (form.current?.checkValidity() && latestEdits.current === edits)
        void write('save', undefined, true);
    }, 1800);
    return () => window.clearTimeout(timer);
  }, [
    autosave.enabled,
    sync.leader,
    writable,
    item,
    busy,
    switching,
    dirty,
    blocked,
    tab,
    conflict,
    resolving,
    paused,
    edits,
    composing,
  ]);
  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      if (
        e.defaultPrevented ||
        e.isComposing ||
        e.altKey ||
        e.shiftKey ||
        !(e.metaKey || e.ctrlKey) ||
        e.key.toLowerCase() !== 's'
      )
        return;
      e.preventDefault();
      if (
        e.repeat ||
        document.querySelector('dialog[open]') ||
        busy ||
        switching ||
        !writable ||
        conflict ||
        (!dirty && item.id)
      )
        return;
      if (tab !== 'Fields') return;
      if (blocked || !form.current?.checkValidity()) setShowPreview(false);
      if (!blocked) form.current?.requestSubmit();
    }
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  }, [busy, switching, writable, conflict, dirty, item.id, tab, blocked]);
  async function write(
    action: 'save' | 'restore' | 'publish' | 'unpublish',
    source?: number,
    automaticSave = false,
  ) {
    if (busy || writing.current || switching || conflict) return;
    if (
      action !== 'save' &&
      (dirty ||
        !confirm(
          action === 'restore'
            ? 'Restore revision ' + source + ' as a new draft?'
            : action === 'publish'
              ? 'Publish the saved draft of “' + headline(model, item) + '”?'
              : 'Unpublish “' + headline(model, item) + '”? The draft and history will be kept.',
        ))
    )
      return;
    writing.current = true;
    saving(automaticSave);
    setBusy(true);
    onWriting(true);
    setError('');
    try {
      const token = crypto.randomUUID();
      const path = { id: item.id };
      let result: Item;
      if (action === 'save' && !item.id) {
        result = await client.raw('post', '/v1/entries', {
          body: { model: model.id, data },
          idempotencyKey: token,
        });
      } else if (action === 'save') {
        const operations = Object.keys(edits).map(k =>
          Object.hasOwn(data, k)
            ? { op: 'set', path: pointer(k), value: data[k] }
            : { op: 'unset', path: pointer(k) },
        );
        result = await client.raw('patch', '/v1/entries/{id}', {
          path,
          body: { expected_revision: item.revision, operations },
          idempotencyKey: token,
        });
      } else {
        const body =
          action === 'restore'
            ? { expected_revision: item.revision, source_revision: source }
            : {
                expected_published_revision: item.published_revision,
                ...(action === 'publish' ? { revision: item.revision } : {}),
              };
        result = await client.raw('post', '/v1/entries/{id}/' + action, {
          path,
          body,
          idempotencyKey: token,
        });
      }
      if (result.model === sharedSectionsModel.id) refreshShared(client, result.id, result);
      if (action === 'save' && item.id && sync.saved(result)) return;
      if (automaticSave) {
        const pending = pendingEdits(item.data, edits, latestEdits.current);
        replaceEdits(pending);
        onSaved(result, true);
      } else onSaved(result);
    } catch (e) {
      if (action === 'save') pause(true);
      setConflict(
        action === 'save' &&
          !!item.id &&
          e instanceof CMSApiError &&
          e.code === 'revision_conflict',
      );
      if (action === 'save') setShowPreview(false);

      setError(
        errorText(e) +
          (e instanceof CMSApiError && e.details ? ' ' + JSON.stringify(e.details) : ''),
      );
    } finally {
      writing.current = false;
      saving(false);
      onWriting(false);
      setBusy(false);
    }
  }
  const publishable = can('content:publish') && item.id && item.status !== 'archived';
  const [actions, setActions] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    setActions(document.getElementById('actions'));
  }, []);
  return (
    <LiveProvider value={sync.live}>
      <Collaboration
        key={item.id}
        client={client}
        item={item}
        actor={actor}
        can={can}
        focus={tab === 'Fields' ? focus : ''}
      >
        {actions &&
          createPortal(
            <>
              <span className="saved">
                {automatic ? (
                  'Saving…'
                ) : dirty ? (
                  'Unsaved changes'
                ) : item.id ? (
                  <>
                    <Check /> Saved
                  </>
                ) : (
                  'New draft'
                )}
              </span>
              {writable && (
                <button
                  type="submit"
                  form="edit"
                  aria-keyshortcuts="Control+S Meta+S"
                  title="Save draft (⌘S or Ctrl+S)"
                  disabled={
                    busy || conflict || (!dirty && !!item.id) || !!blocked || tab !== 'Fields'
                  }
                >
                  Save draft
                </button>
              )}
              {publishable && (
                <div className="publishGroup">
                  <button
                    className="primary"
                    disabled={busy || conflict || dirty || item.status === 'published'}
                    onClick={() => write('publish')}
                  >
                    Publish
                  </button>
                  <button
                    aria-label="Publishing options"
                    className="primary"
                    disabled={busy || conflict || dirty}
                    popoverTarget="publish-menu"
                  >
                    <ChevronDown />
                  </button>
                  <div
                    popover="auto"
                    id="publish-menu"
                    onClick={e => e.currentTarget.hidePopover()}
                  >
                    {can('content:write') && (
                      <>
                        <button onClick={() => stage('schedule')}>Schedule publication</button>
                        <button onClick={() => stage('stage')}>Stage release</button>
                      </>
                    )}
                    {item.published_revision != null && (
                      <>
                        <button onClick={viewPublished}>View published version</button>
                        <button className="danger" onClick={() => write('unpublish')}>
                          Unpublish
                        </button>
                      </>
                    )}
                    {!can('content:write') && item.published_revision == null && (
                      <small>No additional actions</small>
                    )}
                  </div>
                </div>
              )}
            </>,
            actions,
          )}
        <main
          onCompositionStart={() => compose(true)}
          onCompositionEnd={() => compose(false)}
          inert={switching}
          className={showPreview ? 'editor hide-small' : 'editor'}
        >
          <div className="editorhead">
            <div className="row">
              <span className={'badge ' + item.status}>
                <i className={item.status} />
                {statuses[item.status]}
              </span>
              {!item.id && <small>New entry</small>}
              {writable && item.id && (
                <>
                  <label
                    className="autosave"
                    title="Save valid drafts after a pause while editing in this tab"
                  >
                    <input
                      type="checkbox"
                      checked={autosave.enabled}
                      disabled={automatic}
                      onChange={autosave.toggle}
                    />
                    Autosave
                  </label>
                  <span aria-live="polite" className="autosaveState">
                    {autosave.enabled &&
                      (automatic ? (
                        'Saving…'
                      ) : paused && dirty && !conflict ? (
                        <button
                          onClick={() => {
                            pause(false);
                            setError('');
                          }}
                        >
                          Resume autosave
                        </button>
                      ) : null)}
                  </span>
                </>
              )}
              {item.id && (
                <button
                  className="icon"
                  title="Reload entry"
                  aria-label="Reload entry"
                  onClick={reload}
                >
                  <RefreshCw />
                </button>
              )}
              <button className="mobilePreview" onClick={() => setShowPreview(true)}>
                <Eye />
                Preview
              </button>
            </div>
            <h1>{headline(model, item)}</h1>
            {item.url && (
              <small className="entryPath" title="Page path">
                {item.url}
              </small>
            )}
            {sync.status && (
              <div className="liveIndicator" data-state={sync.status} aria-live="polite">
                <i />
                {sync.status}
                {sync.status === 'Live'
                  ? sync.peers
                    ? ' · ' + (1 + sync.peers) + ' editors'
                    : ' · Changes sync as you type'
                  : sync.status === 'Disconnected'
                    ? ' · Save your work before reloading'
                    : sync.status === 'Local editing'
                      ? ' · Live sync unavailable'
                      : ''}
              </div>
            )}
            <Presence />
            <div className="tabs">
              {[
                ['Fields', FilePenLine],
                ['Changes', GitCompareArrows],
                ['History', History],
                ...(item.id
                  ? [
                      ['Discussion', MessageSquare],
                      ['Translations', Languages],
                    ]
                  : []),
              ].map(([name, Icon]) => (
                <button
                  aria-pressed={tab === name}
                  key={String(name)}
                  className={tab === name ? 'active' : ''}
                  disabled={!item.id && name !== 'Fields'}
                  onClick={() => setTab(String(name))}
                >
                  <Icon />
                  {String(name)}
                </button>
              ))}
            </div>
          </div>
          {error && (
            <div role="alert">
              {error}{' '}
              {conflict && (
                <button disabled={!!blocked} onClick={() => resolve(true)}>
                  Review changes
                </button>
              )}
            </div>
          )}
          {resolving && (
            <ResolveDraft
              item={item}
              model={model}
              client={client}
              edits={edits}
              data={data}
              close={() => resolve(false)}
              apply={(latest, keep) => {
                resolve(false);
                setConflict(false);
                setError('');
                pause(Object.keys(keep).length > 0);
                replaceEdits(keep);
                setTab('Fields');
                onSaved(latest, true);
              }}
            />
          )}
          <div className="scroll">
            {tab === 'Fields' ? (
              <form
                ref={form}
                id="edit"
                onSubmit={e => {
                  e.preventDefault();
                  if (writable && !blocked && (!item.id || dirty)) void write('save');
                }}
              >
                <Inspector
                  model={model}
                  data={data}
                  invalid={invalid}
                  item={item}
                  client={client}
                  jump={key => inspect(fieldSource(item.id, key))}
                  openEntry={openEntry}
                />
                {layouts.map(k => (
                  <button
                    key={k}
                    className="layoutShortcut"
                    type="button"
                    onClick={() => inspect(fieldSource(item.id, k))}
                  >
                    <LayoutTemplate />
                    {properties[k].title || label(k)}
                    <small>{Array.isArray(data[k]) ? data[k].length : 0} sections</small>
                    <ChevronDown />
                  </button>
                ))}
                {keys.map(k => (
                  <Field
                    client={client}
                    can={can}
                    key={k}
                    name={k}
                    value={edits[k] ?? text(item.data[k])}
                    schema={properties[k]}
                    required={!!model.schema.required?.includes(k)}
                    disabled={disabled(k)}
                    builder={
                      layouts.includes(k)
                        ? {
                            model: model.id,
                            entry: item.id,
                            active: focus === k && section?.name === k ? section.id : undefined,
                            activate: id => {
                              setFocus(k);
                              selectSection({ name: k, id });
                            },
                          }
                        : undefined
                    }
                    focus={() => setFocus(k)}
                    change={value => change(k, value)}
                  />
                ))}
                {!keys.length && <p>No visible fields for this model.</p>}
                {malformed.length > 0 && (
                  <p role="alert">Check the button links in the page builder before saving.</p>
                )}
                {invalid.length > 0 && <p role="alert">Invalid JSON in {invalid.join(', ')}</p>}
              </form>
            ) : tab === 'Discussion' ? (
              <Discussion client={client} item={item} can={can} actor={actor} />
            ) : tab === 'Translations' ? (
              <Localization
                client={client}
                item={item}
                can={can}
                actor={actor}
                model={model}
                openEntry={openEntry}
              />
            ) : (
              <Versions
                key={tab + item.revision}
                tab={tab}
                client={client}
                item={item}
                restore={writable ? v => write('restore', v) : undefined}
                disabled={busy || conflict || dirty}
              />
            )}
          </div>
        </main>
        {published && (
          <Modal title="Published version" close={() => setPublished(null)} busy={false}>
            <Preview
              readOnly
              properties={properties}
              layouts={layouts}
              client={client}
              allowLaunch={false}
              dirty={false}
              item={item}
              data={published}
              demo={demo}
              keys={keys}
              visible
              focus=""
              close={() => setPublished(null)}
            />
          </Modal>
        )}
        <Preview
          properties={properties}
          layouts={layouts}
          layoutLimits={Object.fromEntries(layouts.map(key => [key, properties[key].maxItems]))}
          richKeys={richKeys}
          section={section}
          moveSection={
            tab === 'Fields'
              ? k =>
                  !disabled(k)
                    ? (value, id) => {
                        change(k, value);
                        if (id === undefined) return;
                        setShowPreview(false);
                        setFocus(k);
                        selectSection({ name: k, id });
                      }
                    : undefined
              : undefined
          }
          onEdit={setFocus}
          inline={
            visual && writable && (!busy || automatic)
              ? k => {
                  const s = properties[k];
                  return !disabled(k) &&
                    (s?.['x-cms-richtext'] ||
                      (s?.type === 'string' &&
                        !s.enum &&
                        !s['x-cms-asset'] &&
                        !s['x-cms-reference']))
                    ? (v: string) => change(k, v)
                    : undefined;
                }
              : undefined
          }
          client={client}
          allowLaunch={!demo && can('preview:create') && !!item.id}
          dirty={dirty}
          item={item}
          data={data}
          demo={demo}
          focus={focus}
          keys={keys}
          visible={showPreview}
          close={() => setShowPreview(false)}
        />
      </Collaboration>
    </LiveProvider>
  );
}
