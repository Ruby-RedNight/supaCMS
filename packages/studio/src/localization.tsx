import { useEffect, useRef, useState } from 'react';
import { Languages as LanguageIcon, ArrowUpRight, Plus } from 'lucide-react';
import { fieldSource } from '@supacms/client/preview';
import { type Hub, usePage } from './hub';
import { isLayout } from './layout';
import { PageSections } from './builder';
import { Blocks, formatted } from './fields';
import { type Access, Modal } from './releases';
import {
  type Item,
  type Model,
  type Data,
  label,
  statuses,
  errorText,
  headline,
  text,
} from './types';
import './localization.css';

type Language = { code: string; fallback: string | null };
type Localized = Item & { locale: string; translation_key: string | null };
type EntryAccess = Access & { item: Item; model?: Model; openEntry: (id: string) => void };

const display = new Intl.DisplayNames(['en'], { type: 'language' });
function language(code: string) {
  if (code === 'und') return 'Unassigned';
  try {
    return display.of(code) || code;
  } catch {
    return code;
  }
}
function useLanguages(client: Access['client']) {
  const [locales, set] = useState<Language[]>(),
    [error, fail] = useState(''),
    [version, reload] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    fail('');
    client
      .raw('get', '/v1/locales', { signal: controller.signal })
      .then(p => {
        if (!controller.signal.aborted) set(p.items.filter((l: Language) => l.code !== 'und'));
      })
      .catch(e => {
        if (!controller.signal.aborted) fail(errorText(e));
      });
    return () => controller.abort();
  }, [client, version]);
  return { locales, error, refresh: () => reload(v => v + 1) };
}
function LocaleSettings({
  hub,
  locales,
  saved,
  close,
}: {
  hub: Hub;
  locales: Language[];
  saved: () => void;
  close: () => void;
}) {
  const [code, set] = useState(''),
    [busy, wait] = useState(false),
    [error, fail] = useState('');
  const existing = locales.find(l => l.code === code);
  return (
    <Modal title="Manage languages" busy={busy} close={close}>
      <form
        onSubmit={async e => {
          e.preventDefault();
          const fallback = new FormData(e.currentTarget).get('fallback') || null;
          if (
            existing &&
            !confirm('Change the fallback for ' + language(code) + ' across the project?')
          )
            return;
          wait(true);
          fail('');
          try {
            await hub.client.raw('put', '/v1/locales/{id}', {
              path: { id: code },
              body: { fallback },
              idempotencyKey: crypto.randomUUID(),
            });
            saved();
          } catch (e) {
            fail(errorText(e));
          } finally {
            wait(false);
          }
        }}
      >
        <p>Choose a configured language to change its fallback, or enter a new language tag.</p>
        <label>
          Language code
          <input
            required
            list="locale-options"
            placeholder="pt-BR"
            value={code}
            onChange={e => set(e.target.value.trim())}
          />
        </label>
        <datalist id="locale-options">
          {locales.map(l => (
            <option key={l.code} value={l.code}>
              {language(l.code)}
            </option>
          ))}
        </datalist>
        <label>
          Fallback language
          <select key={code} name="fallback" defaultValue={existing?.fallback || ''}>
            <option value="">No fallback</option>
            {locales
              .filter(l => l.code !== code)
              .map(l => (
                <option key={l.code} value={l.code}>
                  {language(l.code)}
                </option>
              ))}
          </select>
        </label>
        {error && <p role="alert">{error}</p>}
        <div className="dialogActions">
          <button disabled={code === 'und'} className="primary">
            {existing ? 'Update fallback' : 'Add language'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
export function Languages({ hub }: { hub: Hub }) {
  const { locales, error, refresh } = useLanguages(hub.client);
  const [manage, show] = useState(false),
    [locale, filter] = useState(''),
    [collection, select] = useState(''),
    [status, choose] = useState(''),
    [focus, inspect] = useState<Localized>(),
    [version, reload] = useState(0);
  const fallback = locales?.find(l => l.code === locale)?.fallback;
  const query: Record<string, string> = {};
  if (locale) query.locale = locale;
  if (collection) query.model = collection;
  if (status) query.status = status;
  return (
    <section className="languages">
      <div className="heading">
        <h1>Languages</h1>
        {hub.can('admin') && (
          <button onClick={() => show(true)}>
            <LanguageIcon />
            Manage languages
          </button>
        )}
      </div>
      {error && <p role="alert">{error}</p>}
      {locales && (
        <>
          <div className="feedTabs">
            {[{ code: '', fallback: null }, ...locales, { code: 'und', fallback: null }].map(l => (
              <button key={l.code} aria-pressed={locale === l.code} onClick={() => filter(l.code)}>
                {l.code ? language(l.code) : 'All languages'}
                {l.code && l.code !== 'und' && <small>{l.code}</small>}
              </button>
            ))}
          </div>
          {locale && locale !== 'und' && (
            <p>{fallback ? 'Falls back to ' + language(fallback) : 'No fallback language'}</p>
          )}
          {!locales.length && (
            <p>Configure languages with an administrator before assigning entries.</p>
          )}
          {manage && (
            <LocaleSettings
              hub={hub}
              locales={locales}
              close={() => show(false)}
              saved={() => {
                show(false);
                refresh();
              }}
            />
          )}
        </>
      )}
      <div className="languageFilters">
        <select
          aria-label="Language collection"
          value={collection}
          onChange={e => select(e.target.value)}
        >
          <option value="">All collections</option>
          {hub.models.map(m => (
            <option key={m.id} value={m.id}>
              {m.title || m.id}
            </option>
          ))}
        </select>
        <select
          aria-label="Publication status"
          value={status}
          onChange={e => choose(e.target.value)}
        >
          <option value="">All active entries</option>
          {['draft', 'published', 'draft_changes'].map(s => (
            <option key={s} value={s}>
              {statuses[s]}
            </option>
          ))}
        </select>
      </div>
      <LanguageList
        key={JSON.stringify(query) + version}
        hub={hub}
        query={query}
        inspect={inspect}
      />
      {focus && (
        <Modal
          title="Translations"
          close={() => {
            inspect(undefined);
            reload(n => n + 1);
          }}
          busy={false}
        >
          <Localization {...hub} item={focus} model={hub.models.find(m => m.id === focus.model)} />
        </Modal>
      )}
    </section>
  );
}
function LanguageList({
  hub,
  query,
  inspect,
}: {
  hub: Hub;
  query: Record<string, string>;
  inspect: (i: Localized) => void;
}) {
  const feed = usePage<Localized>(hub.client, '/v1/entries', query);
  return (
    <>
      {feed.rows.map(item => {
        const m = hub.models.find(m => m.id === item.model);
        return (
          m && (
            <button className="feedRow" key={item.id} onClick={() => inspect(item)}>
              <span>
                <b>{headline(m, item)}</b>
                <small>
                  {m.title || m.id} · {item.id}
                </small>
              </span>
              <span className="localeName" lang="en">
                {language(item.locale)}
              </span>
              <span className={'badge ' + item.status}>{statuses[item.status]}</span>
            </button>
          )
        );
      })}
      {feed.tail || (!feed.rows.length && <p>No entries match these filters.</p>)}
    </>
  );
}

async function assign(
  client: Access['client'],
  item: Item,
  locale: string,
  key: string,
  idempotencyKey = crypto.randomUUID(),
) {
  return client.raw('put', '/v1/entries/{id}/locale', {
    path: { id: item.id },
    body: { locale, translation_key: key, expected_revision: item.revision },
    idempotencyKey,
  });
}
function Assign({
  source,
  locales,
  client,
  saved,
}: {
  source: Localized;
  locales: Language[];
  client: Access['client'];
  saved: () => void;
}) {
  const [busy, wait] = useState(false),
    [error, fail] = useState('');
  return (
    <form
      onSubmit={async e => {
        e.preventDefault();
        const form = new FormData(e.currentTarget);
        const code = String(form.get('locale')),
          key = String(form.get('key'));
        if (
          !confirm(
            'Permanently assign ' +
              language(code) +
              ' and translation group “' +
              key +
              '” to this entry?',
          )
        )
          return;
        wait(true);
        fail('');
        try {
          await assign(client, source, code, key);
          saved();
        } catch (e) {
          fail(errorText(e));
        } finally {
          wait(false);
        }
      }}
    >
      <p>
        Language and group assignments are permanent. Use the same group key for translations of
        this entry.
      </p>
      <label>
        Source language
        <select name="locale" required defaultValue="">
          <option disabled value="">
            Choose language
          </option>
          {locales.map(l => (
            <option value={l.code} key={l.code}>
              {language(l.code)}
            </option>
          ))}
        </select>
      </label>
      <label>
        Translation group key
        <input name="key" defaultValue={source.id} maxLength={80} required />
      </label>
      {error && <p role="alert">{error}</p>}
      <button disabled={busy} className="primary">
        Assign language
      </button>
    </form>
  );
}

export function Localization(props: EntryAccess) {
  const { client, item, model, can, openEntry } = props;
  const { locales, error } = useLanguages(client);
  const [source, set] = useState<Localized>(),
    [siblings, list] = useState<Localized[]>([]),
    [target, choose] = useState(''),
    [problem, fail] = useState(''),
    [version, reload] = useState(0),
    [note, notify] = useState('');
  useEffect(() => {
    const ac = new AbortController(),
      signal = ac.signal;
    async function load() {
      const entry: Localized = await client.raw('get', '/v1/entries/{id}', {
        path: { id: item.id },
        signal,
      });
      const rows: Localized[] = [];
      if (entry.translation_key) {
        for (const status of [undefined, 'archived']) {
          let after: string | undefined;
          do {
            const page = await client.raw('get', '/v1/entries', {
              query: {
                translation_key: entry.translation_key,
                model: entry.model,
                status,
                limit: 100,
                after,
              },
              signal,
            });
            rows.push(...page.items);
            after = page.next_cursor;
          } while (after);
        }
      }
      if (!signal.aborted) {
        set(entry);
        list(rows);
      }
    }
    set(undefined);
    fail('');
    load().catch(e => {
      if (!signal.aborted) fail(errorText(e));
    });
    return () => ac.abort();
  }, [client, item.id, item.revision, version]);
  if (error || problem) return <p role="alert">{error || problem}</p>;
  if (!source || !locales) return <p>Loading translations…</p>;
  const writable = can('content:write') && source.status !== 'archived';
  const targetEntry = siblings.find(i => i.locale === target);
  return (
    <section className="translationPanel">
      <b>{model ? headline(model, source) : source.id}</b>
      <p>
        {language(source.locale)} · Saved revision {source.revision}
      </p>
      <button onClick={() => openEntry(source.id)}>
        Open saved entry <ArrowUpRight />
      </button>
      {note && <p role="status">{note}</p>}
      {!locales.length ? (
        <p>Ask an administrator to configure languages.</p>
      ) : model?.kind === 'singleton' ? (
        <p>Singletons cannot have separate translation entries.</p>
      ) : !source.translation_key ? (
        source.published_revision != null ? (
          <p>Only unpublished drafts can be assigned a language.</p>
        ) : writable ? (
          <Assign
            source={source}
            client={client}
            locales={locales}
            saved={() => {
              notify('Language assigned.');
              reload(v => v + 1);
            }}
          />
        ) : (
          <p>No language assigned.</p>
        )
      ) : (
        <>
          <p>Translation group · {source.translation_key}</p>
          {locales
            .filter(l => l.code !== source.locale)
            .map(l => {
              const sibling = siblings.find(s => s.locale === l.code);
              return (
                <div key={l.code} className="translationRow">
                  <div>
                    <b>{language(l.code)}</b>
                    <small>{sibling ? statuses[sibling.status] : 'Missing'}</small>
                  </div>
                  {sibling?.status === 'archived' ? (
                    <small>Restore in Archive</small>
                  ) : (
                    <>
                      {sibling && (
                        <button
                          aria-label={'Open ' + language(l.code)}
                          onClick={() => openEntry(sibling.id)}
                        >
                          <ArrowUpRight />
                        </button>
                      )}
                      {(writable || sibling) && (
                        <button
                          aria-label={(sibling ? 'Compare ' : 'Translate to ') + language(l.code)}
                          onClick={() => choose(l.code)}
                        >
                          {sibling ? (
                            'Compare'
                          ) : (
                            <>
                              <Plus />
                              Translate
                            </>
                          )}
                        </button>
                      )}
                    </>
                  )}
                </div>
              );
            })}
          {!locales.some(l => l.code !== source.locale) && (
            <p>Add another language to create a translation.</p>
          )}
          {target && (
            <Compare
              {...props}
              source={source}
              target={targetEntry}
              code={target}
              close={() => choose('')}
              done={() => {
                choose('');
                notify('Translation saved as a draft.');
                reload(n => n + 1);
              }}
            />
          )}
        </>
      )}
    </section>
  );
}

type PairProps = EntryAccess & {
  source: Localized;
  target?: Localized;
  code: string;
  done: () => void;
  close: () => void;
};
function Compare({
  client,
  source,
  target,
  code,
  close,
  done,
  actor,
  can,
  model,
  openEntry,
}: PairProps) {
  const [busy, wait] = useState(false),
    [error, fail] = useState(''),
    [pending, hold] = useState<Item>(),
    [edits, change] = useState<Data>({});
  const [draftId] = useState(() => crypto.randomUUID());
  const [linkKey] = useState(() => crypto.randomUUID());
  const replay = useRef({ body: '', key: crypto.randomUUID() });
  const properties = model?.schema.properties ?? {};
  const writable = can('content:write') && source.status !== 'archived';
  const permitted = (k: string) =>
    writable &&
    (can('admin') || !actor.policy?.write_fields || actor.policy.write_fields.includes(k));
  const base = target?.data ?? source.data;
  const data = { ...base, ...edits };
  const dirty = Object.keys(edits).filter(k => edits[k] !== base[k]);
  const keys = Array.from(new Set([...Object.keys(source.data), ...Object.keys(base)]));
  const restricted = !target && keys.some(k => !permitted(k));
  useEffect(() => {
    if (!dirty.length && !busy) return;
    function guard(e: BeforeUnloadEvent) {
      e.preventDefault();
      e.returnValue = true;
    }
    window.addEventListener('beforeunload', guard);
    return () => window.removeEventListener('beforeunload', guard);
  }, [dirty.length, busy]);
  async function save() {
    wait(true);
    fail('');
    try {
      if (target) {
        const operations = dirty.map(k => ({
          op: 'set',
          path: fieldSource(target.id, k).field,
          value: data[k],
        }));
        const body = { expected_revision: target.revision, operations };
        if (replay.current.body !== JSON.stringify(body))
          replay.current = { body: JSON.stringify(body), key: crypto.randomUUID() };
        await client.raw('patch', '/v1/entries/{id}', {
          path: { id: target.id },
          body,
          idempotencyKey: replay.current.key,
        });
      } else {
        // The API creates the draft and assigns its locale separately. Keep its ID across retries.
        let draft = pending;
        if (!draft) {
          const body = { model: source.model, id: draftId, data };
          if (replay.current.body !== JSON.stringify(body))
            replay.current = { body: JSON.stringify(body), key: crypto.randomUUID() };
          const created: Item = await client.raw('post', '/v1/entries', {
            body,
            idempotencyKey: replay.current.key,
          });
          hold(created);
          draft = created;
        }
        await assign(client, draft, code, source.translation_key!, linkKey);
      }
      done();
    } catch (e) {
      fail(errorText(e));
    } finally {
      wait(false);
    }
  }
  function update(k: string, value: unknown) {
    change(prev => ({ ...prev, [k]: value }));
  }
  return (
    <Modal
      title={language(source.locale) + ' → ' + language(code)}
      busy={busy}
      close={() => {
        if (pending || !dirty.length || confirm('Discard unsaved translation edits?')) close();
      }}
    >
      <form
        className="translateForm"
        onSubmit={e => {
          e.preventDefault();
          void save();
        }}
      >
        <p>
          {target
            ? 'Compare the saved drafts. Saving keeps the published version unchanged.'
            : 'Start from the saved draft. Other fields are copied into a new entry in this translation group.'}
        </p>
        {keys.map(k => {
          const s = properties[k];
          const name = s?.title || label(k);
          const enabled = permitted(k) && !pending && !restricted;
          const editable =
            enabled &&
            s?.type === 'string' &&
            !s.enum &&
            !s['x-cms-reference'] &&
            !s['x-cms-asset'];
          const rich = s?.['x-cms-richtext'];
          const layout = s && isLayout(s);
          const blocks = rich || (s?.['x-cms-keyed'] && s.items?.properties);
          const show = (value: unknown) =>
            layout ? (
              <PageSections client={client} value={value} />
            ) : rich ? (
              formatted(value)
            ) : (
              text(value) || '—'
            );
          return (
            <section key={k}>
              <b>{name}</b>
              <div className="translationPair">
                <div lang={source.locale} dir="auto">
                  {show(source.data[k])}
                </div>
                {blocks && enabled ? (
                  <div className="translationBlocks" lang={code} dir="auto">
                    <Blocks
                      client={client}
                      can={can}
                      schema={s}
                      value={text(data[k])}
                      change={v => update(k, JSON.parse(v))}
                      id={'translated-' + k}
                      disabled={busy}
                      focus={() => {}}
                    />
                  </div>
                ) : editable ? (
                  <textarea
                    lang={code}
                    dir="auto"
                    aria-label={language(code) + ' ' + name}
                    value={text(data[k])}
                    onChange={e => update(k, e.target.value)}
                    required={!!model?.schema.required?.includes(k)}
                    rows={Math.min(9, Math.max(2, Math.ceil(text(source.data[k]).length / 40)))}
                    maxLength={s.maxLength}
                    minLength={s.minLength}
                  />
                ) : (
                  <div lang={code} dir="auto">
                    {show(data[k])}
                  </div>
                )}
              </div>
            </section>
          );
        })}
        {restricted && <p>Your role cannot copy every field from this entry.</p>}
        {pending && (
          <p>
            Draft {pending.id} exists. Retry linking it to {language(code)} or open the saved entry
            to assign its language later.
          </p>
        )}
        {error && <p role="alert">{error}</p>}
        <div className="dialogActions">
          {pending && (
            <button type="button" onClick={() => openEntry(pending.id)}>
              Open unlinked draft
            </button>
          )}
          {writable && !restricted && (
            <button className="primary" disabled={!!target && !dirty.length}>
              {pending ? 'Retry linking' : target ? 'Save translation' : 'Create translation'}
            </button>
          )}
        </div>
      </form>
    </Modal>
  );
}
