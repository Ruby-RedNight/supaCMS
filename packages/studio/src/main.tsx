import { LinkContext } from './destination';
import { Navigation } from './navigation';
import { Languages } from './localization';
import { SiteDemo } from './site-demo';
import { Reviews } from './reviews';
import { Models, SettingsPanel } from './manage';
import { Media } from './media';
import { lazy, Suspense, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { SupaCMS } from '@supacms/client';
import {
  BookOpen,
  ChevronDown,
  FileText,
  LogOut,
  Menu,
  Plus,
  RefreshCw,
  Search,
  SlidersHorizontal,
  X,
  Layers,
} from 'lucide-react';
import { Explorer } from './explorer';
import { Modal, ReleaseManager, Stage, type Intent } from './releases';
import { ArrowLeft, Users, Settings } from 'lucide-react';

import type { AuthConfig } from './sign-in';
const SignIn = lazy(() => import('./sign-in').then(m => ({ default: m.SignIn })));
const Editor = lazy(() => import('./editor').then(m => ({ default: m.Editor })));
import { Landscape } from './landscape';
import { type Actor, type Item, type Model, headline, errorText, statuses } from './types';
import '@fontsource-variable/dm-sans';
import './style.css';
import './explorer.css';
import './hub.css';
import { Home, Calendar, Palette, pages, type View } from './hub';

const endpoint = import.meta.env.VITE_CMS_URL || 'http://127.0.0.1:4310';

const Brand = () => (
  <strong className="brand">
    <Layers size={25} strokeWidth={2.6} />
    supaCMS <span>Studio</span>
  </strong>
);
type Session = {
  email?: string;
  prettyPaths?: boolean;
  token?: string;
  client: SupaCMS;
  actor: Actor;
  models: Model[];
  demo: boolean;
};
function App() {
  const [auth, setAuth] = useState<AuthConfig>();
  const [configError, setConfigError] = useState(false);
  const [session, setSession] = useState<Session>();
  const [error, setError] = useState(''),
    [loading, setLoading] = useState(true);
  async function connect(demo: boolean, token?: string, prettyPaths = false) {
    setLoading(true);
    setError('');
    try {
      const client = new SupaCMS(demo ? location.origin : endpoint, token);
      const actor: Actor = await client.raw('get', '/v1/me');
      const models: Model[] = (await client.raw('get', '/v1/models')).items;
      setSession({ client, actor, models, demo, token, prettyPaths });
    } catch (e) {
      setError(errorText(e));
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    const url = import.meta.env.VITE_SUPABASE_URL,
      key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
    if (url || key) {
      if (!url || !key || !import.meta.env.VITE_CMS_URL) setConfigError(true);
      else setAuth({ url, key, endpoint });
      return;
    }
    if (import.meta.env.VITE_CMS_URL) {
      setLoading(false);
      return;
    }
    fetch('/studio-demo')
      .then(r => r.json())
      .then(c =>
        c.supabase
          ? setAuth({ ...c.supabase, endpoint: location.origin })
          : c.demo
            ? connect(true, undefined, c.prettyPaths)
            : setLoading(false),
      )
      .catch(() => setLoading(false));
  }, []);
  const route = document.querySelector<HTMLMetaElement>('meta[name="supacms-page"]');
  const site = route
    ? decodeURIComponent(route.content)
    : new URLSearchParams(location.search).get('demo-site');

  if (configError)
    return (
      <main className="login" role="alert">
        Configure Studio with the CMS URL, Supabase URL and publishable key.
      </main>
    );
  if (auth)
    return (
      <Suspense fallback={<main className="login">Opening Studio…</main>}>
        <SignIn config={auth}>
          {editor => (
            <LinkContext.Provider value={editor}>
              <Workspace {...editor} />
            </LinkContext.Provider>
          )}
        </SignIn>
      </Suspense>
    );
  if (session)
    return (
      <LinkContext.Provider value={session}>
        {session.demo && site ? (
          <SiteDemo client={session.client} id={site} route={route} />
        ) : (
          <Workspace
            {...session}
            logout={() => {
              history.replaceState(null, '', location.pathname);
              setSession(undefined);
            }}
          />
        )}
      </LinkContext.Provider>
    );
  return (
    <main className="login">
      <Brand />
      {loading ? (
        <p>Opening Studio…</p>
      ) : (
        <form
          onSubmit={e => {
            e.preventDefault();
            void connect(false, String(new FormData(e.currentTarget).get('token')).trim());
          }}
        >
          <h1>Connect to your CMS</h1>
          <p>{endpoint}</p>
          <label>
            Editor token or mapped Supabase JWT
            <input type="password" required name="token" autoComplete="off" />
          </label>
          <small>
            Use a scoped editor credential. It stays in memory until you disconnect or reload.
          </small>
          {error && <p role="alert">{error}</p>}
          <button className="primary">Connect</button>
        </form>
      )}
    </main>
  );
}

function Workspace({
  email,
  token,
  client,
  actor,
  models: initialModels,
  demo,
  logout,
}: Session & { logout: () => void }) {
  const [models, setModels] = useState(initialModels);
  const [palette, toggle] = useState(false),
    [release, review] = useState<string>();
  const [view, setView] = useState<View>(
    !initialModels.length &&
      (actor.scopes.includes('admin') || actor.scopes.includes('schema:write'))
      ? 'models'
      : 'home',
  );
  useEffect(() => {
    function keys(e: KeyboardEvent) {
      if (!e.defaultPrevented && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (!document.querySelector('dialog[open]') || palette) toggle(!palette);
      }
    }
    window.addEventListener('keydown', keys);
    return () => window.removeEventListener('keydown', keys);
  }, [palette]);
  const [menuModel, setMenuModel] = useState<string>();
  const [visual, setVisual] = useState(false);
  const [staging, setStaging] = useState<{ items: Item[]; intent: Intent }>();
  const [notice, setNotice] = useState('');
  const [generation, reset] = useState(0);
  const [model, setModel] = useState(models[0]),
    [items, setItems] = useState<Item[]>([]),
    [selected, setSelected] = useState<Item>();
  const [switching, setSwitching] = useState(false);
  const [busy, setBusy] = useState(false),
    [dirty, setDirty] = useState(false),
    [writing, setWriting] = useState(false);
  const [query, setQuery] = useState(''),
    [status, setStatus] = useState(''),
    [open, setOpen] = useState(false);
  const [error, setError] = useState(''),
    [cursor, setCursor] = useState<string | null>(null);
  const can = (scope: string) => actor.scopes.includes('admin') || actor.scopes.includes(scope);
  const leave = () =>
    !busy &&
    !writing &&
    (!dirty ||
      confirm('Leave this draft? Unsaved changes may be lost if you are the last editor.'));
  function select(item?: Item, field = '', discussion?: string) {
    reset(n => n + 1);
    setSelected(item);
    setOpen(false);
    setDirty(false);
    const params = new URLSearchParams();
    if (item?.id) params.set('entry', item.id);
    if (field) params.set('field', field);
    if (discussion) params.set('discussion', discussion);
    history.replaceState(
      null,
      '',
      location.pathname + location.search + (params.size ? '#' + params : ''),
    );
  }
  async function load(
    m: Model,
    after?: string,
    requested?: string,
    field = '',
    archive = view === 'archives',
    discussion?: string,
  ) {
    if (!after) setMenuModel(view === 'navigation' ? m.id : undefined);
    setSwitching(!after);
    setBusy(true);
    setError('');
    try {
      const item: Item | undefined = requested
        ? await client.raw('get', '/v1/entries/{id}', { path: { id: requested } })
        : undefined;
      if (item) {
        const found = models.find(v => v.id === item.model);
        if (!found)
          throw new Error('This model is unavailable. Reconnect to refresh the model list.');
        m = found;
      }
      const page: { items: Item[]; next_cursor: string | null } = await client.raw(
        'get',
        '/v1/entries',
        { query: { model: m.id, limit: 50, after, status: archive ? 'archived' : undefined } },
      );
      setCursor(page.next_cursor);
      if (after)
        setItems(old => [...old, ...page.items.filter(i => !old.some(e => e.id === i.id))]);
      else {
        setModel(m);
        setQuery('');
        setStatus('');
        setItems(
          item && !page.items.some(e => e.id === item.id) ? [item, ...page.items] : page.items,
        );
        setView(archive ? 'archives' : 'content');
        select(item, field, discussion);
      }
    } catch (e) {
      setError(errorText(e));
    } finally {
      setSwitching(false);
      setBusy(false);
    }
  }
  function loadHash() {
    if (location.hash === '#navigation') {
      select();
      setView('navigation');
      history.replaceState(null, '', '#navigation');
      return;
    }
    const target = new URLSearchParams(location.hash.slice(1));
    if (model && target.has('entry'))
      void load(
        model,
        undefined,
        target.get('entry') || undefined,
        target.get('field') || '',
        false,
        target.get('discussion') || undefined,
      );
  }
  useEffect(() => {
    loadHash();
  }, []);
  useEffect(() => {
    function navigate(e: HashChangeEvent) {
      if (!leave()) {
        history.replaceState(null, '', e.oldURL);
        return;
      }
      loadHash();
    }
    window.addEventListener('hashchange', navigate);
    return () => window.removeEventListener('hashchange', navigate);
  });
  useEffect(() => {
    if (!dirty && !writing) return;
    function guard(e: BeforeUnloadEvent) {
      e.preventDefault();
      e.returnValue = true;
    }
    window.addEventListener('beforeunload', guard);
    return () => window.removeEventListener('beforeunload', guard);
  }, [dirty, writing]);
  function saved(item: Item, inPlace = false) {
    setItems(old =>
      old.some(i => i.id === item.id)
        ? old.map(i => (i.id === item.id ? item : i))
        : [item, ...old],
    );
    if (inPlace) setSelected(item);
    else select(item);
  }
  const [choosing, chooseModel] = useState(false);
  function create() {
    startDraft(model);
  }
  function startDraft(model: Model, initial?: Item['data']) {
    if (!leave()) return;
    setMenuModel(view === 'navigation' ? model.id : undefined);
    chooseModel(false);
    if (!items.length || items[0].model !== model.id || view === 'archives') {
      setItems([]);
      setCursor(null);
    }
    setModel(model);
    const data = Object.fromEntries(
      Object.entries(model.schema.properties ?? {})
        .filter(([, s]) => s.default !== undefined)
        .map(([key, s]) => [key, s.default]),
    );
    setVisual(view === 'visual');
    setView('content');
    select({
      id: '',
      revision: 0,
      published_revision: null,
      model: model.id,
      status: 'draft',
      data: { ...data, ...initial },
    });
  }
  const filtered = items.filter(
    e =>
      (!status || e.status === status) &&
      (headline(model, e) + ' ' + e.id).toLowerCase().includes(query.toLowerCase()),
  );
  const canCreate = can('content:write') && model && (model.kind !== 'singleton' || !items.length);
  const refresh = () => {
    if (leave()) void load(model, undefined, selected?.id);
  };
  function browse(next: Model, archive = false) {
    if (!leave()) return;
    setNotice('');
    setVisual(false);
    void load(next, undefined, undefined, '', archive);
  }
  function go(v: View, id?: string) {
    if (v === 'content' || v === 'archives') {
      if (model) browse(model, v === 'archives');
      return;
    }
    if (!leave()) return;
    select();
    setNotice('');
    setError('');
    review(id);
    if (v === 'navigation') history.replaceState(null, '', '#navigation');
    setView(v);
  }
  function completed(message: string) {
    setStaging(undefined);
    setNotice(message);
    void load(model);
  }
  const perms = { client, can, actor };
  const views = (Object.keys(pages) as View[]).filter(v =>
    v === 'media' ? can('asset:read') : !['content', 'archives', 'visual'].includes(v) || !!model,
  );
  const hub = {
    ...perms,
    models,
    demo,
    browse,
    go,
    create:
      can('content:write') && models.some(m => m.kind === 'collection') && !busy
        ? () => chooseModel(true)
        : undefined,
    openEntry: (id: string, discussion?: string) => {
      if (leave()) {
        setVisual(view === 'visual');
        void load(model, undefined, id, '', false, discussion);
      }
    },
  };
  const quick = (
    <>
      <button aria-label="Quick search" className="quick" onClick={() => toggle(true)}>
        <Search />
        <span>Search</span>
        <kbd>⌘ K</kbd>
      </button>
      {choosing && (
        <Modal title="Choose a collection" close={() => chooseModel(false)} busy={false}>
          {models
            .filter(m => m.kind === 'collection')
            .map(m => (
              <button className="feedRow" key={m.id} onClick={() => startDraft(m)}>
                {m.title || m.id}
              </button>
            ))}
        </Modal>
      )}
      {palette && <Palette views={views} hub={hub} close={() => toggle(false)} />}
    </>
  );
  function link(v: View) {
    const [title, Icon] = pages[v];
    return (
      views.includes(v) && (
        <button key={v} aria-current={view === v} disabled={busy} onClick={() => go(v)}>
          <Icon />
          {title}
        </button>
      )
    );
  }
  if (!selected)
    return (
      <div
        className="library"
        onKeyDown={e => {
          if (e.key === 'Escape') setOpen(false);
        }}
      >
        <header>
          <button
            className="menu icon"
            aria-label="Workspace menu"
            aria-expanded={open}
            onClick={() => setOpen(!open)}
          >
            {open ? <X /> : <Menu />}
          </button>
          <Brand />
          <div className="crumb">
            Workspace <span>/</span> <b>{pages[view][0]}</b>
          </div>
          {quick}
          <button
            aria-label="Refresh"
            className="icon refresh"
            disabled={busy}
            onClick={() => {
              if (view !== 'archives' && view !== 'content') reset(n => n + 1);
              else refresh();
            }}
          >
            <RefreshCw />
          </button>
          {!demo && (
            <button
              className="icon mobileDisconnect"
              aria-label={email ? 'Sign out' : 'Disconnect'}
              title={email ? 'Sign out' : 'Disconnect'}
              onClick={logout}
            >
              <LogOut />
            </button>
          )}
        </header>
        <aside className={open ? 'expanded' : ''}>
          <nav aria-label="Workspace">
            {link('home')}
            {link('content')}
            {link('media')}
            {link('navigation')}
            {link('visual')}
            {link('languages')}
            <div className="railTitle">Collections</div>
            {models.map(m => (
              <button
                key={m.id}
                disabled={busy}
                aria-current={view === 'content' && m.id === model.id}
                onClick={() => browse(m)}
              >
                {m.kind === 'singleton' ? (
                  <Settings />
                ) : m.id === 'authors' ? (
                  <Users />
                ) : (
                  <BookOpen />
                )}
                {m.title || m.id}
              </button>
            ))}
            <div className="railTitle">Publishing</div>
            {link('reviews')}
            {link('calendar')}
            {link('releases')}
            {link('archives')}
            <div className="railTitle">Manage</div>
            {link('models')}
            {link('settings')}
          </nav>
          <footer>
            <span className="avatar">{actor.id[0].toUpperCase()}</span>
            <div>
              <b>{actor.id}</b>
              <small>{demo ? 'Local demo · temporary' : email || client.baseUrl.hostname}</small>
            </div>
            {!demo && (
              <button
                className="icon"
                aria-label={email ? 'Sign out' : 'Disconnect'}
                title={email ? 'Sign out' : 'Disconnect'}
                onClick={logout}
              >
                <LogOut />
              </button>
            )}
          </footer>
        </aside>
        <main className="libraryMain" key={view} inert={switching} onClick={() => setOpen(false)}>
          {error && (
            <div role="alert">
              {error}
              <button onClick={() => go(view)}>Retry</button>
            </div>
          )}
          {notice && (
            <div className="notice" role="status">
              {notice}
              <button className="icon" aria-label="Dismiss" onClick={() => setNotice('')}>
                <X />
              </button>
            </div>
          )}
          {view === 'navigation' ? (
            <Navigation
              key={generation}
              hub={hub}
              open={(m, id, field) => {
                setVisual(false);
                void load(m, undefined, id, field, false);
              }}
              start={(m, name) => {
                if (name) setModels(old => [...old, m]);
                startDraft(
                  m,
                  name
                    ? {
                        navigation: [
                          {
                            kind: 'navigation',
                            _key: crypto.randomUUID(),
                            label: name,
                            items: [
                              { kind: 'link', _key: crypto.randomUUID(), label: 'Home', href: '/' },
                            ],
                          },
                        ],
                      }
                    : undefined,
                );
              }}
            />
          ) : view === 'languages' ? (
            <Languages key={generation} hub={hub} />
          ) : view === 'reviews' ? (
            <Reviews key={generation} hub={hub} />
          ) : view === 'models' ? (
            <Models
              hub={hub}
              key={generation}
              update={m => {
                setModels(old =>
                  old.some(x => x.id === m.id)
                    ? old.map(x => (x.id === m.id ? m : x))
                    : [...old, m],
                );
                if (!model || model.id === m.id) setModel(m);
                setNotice('Model saved.');
              }}
            />
          ) : view === 'settings' ? (
            <SettingsPanel hub={hub} key={generation} />
          ) : view === 'media' ? (
            <Media {...perms} key={generation} />
          ) : view === 'home' || view === 'visual' ? (
            <Home key={generation} hub={hub} visual={view === 'visual'} />
          ) : view === 'calendar' ? (
            <Calendar key={generation} hub={hub} />
          ) : view === 'releases' ? (
            <ReleaseManager initial={release} {...perms} key={generation} />
          ) : (
            <Explorer
              {...perms}
              key={model.id + view + generation}
              model={model}
              models={models}
              demo={demo}
              items={items}
              archive={view === 'archives'}
              changeModel={m => browse(m, true)}
              create={canCreate ? create : undefined}
              select={e => {
                if (leave()) {
                  setNotice('');
                  select(e);
                }
              }}
              busy={busy}
              stage={(items, intent) => setStaging({ items, intent })}
              done={completed}
              more={
                cursor
                  ? () => {
                      if (!busy) void load(model, cursor);
                    }
                  : undefined
              }
            />
          )}
        </main>
        {staging && (
          <Stage
            {...perms}
            {...staging}
            model={model}
            close={() => setStaging(undefined)}
            done={completed}
          />
        )}
      </div>
    );
  return (
    <div className="workspace">
      <header>
        <button className="menu icon" aria-label="Browse entries" onClick={() => setOpen(!open)}>
          {open ? <X /> : <Menu />}
        </button>
        <Brand />
        {menuModel === model.id ? (
          <button className="backList" onClick={() => go('navigation')} aria-label="Navigation">
            <ArrowLeft />
            <span>Navigation</span>
          </button>
        ) : (
          <button aria-label="All entries" className="backList" onClick={() => browse(model)}>
            <ArrowLeft /> <span>All entries</span>
          </button>
        )}
        {model && (
          <div className="crumb">
            {model.title || model.id}
            <span> / </span>
            <b>{selected ? headline(model, selected) : 'Entries'}</b>
          </div>
        )}
        {quick}
        <div id="actions" inert={switching} />
      </header>
      <aside className={open ? 'open' : ''}>
        <div className="sidehead">
          <div className="model">
            <BookOpen />
            <select
              aria-label="Collection"
              value={model?.id}
              disabled={busy || writing}
              onChange={e => {
                const next = models.find(m => m.id === e.target.value);
                if (next && leave()) void load(next);
              }}
            >
              {models.map(m => (
                <option key={m.id} value={m.id}>
                  {m.title || m.id}
                </option>
              ))}
            </select>
            <ChevronDown />
          </div>
          {canCreate && (
            <button className="icon" title="New entry" aria-label="New entry" onClick={create}>
              <Plus />
            </button>
          )}
        </div>
        <div className="search">
          <Search />
          <input
            aria-label="Search loaded entries"
            placeholder="Search entries"
            value={query}
            onChange={e => setQuery(e.target.value)}
          />
          <div className={'filter ' + (status ? 'active' : '')}>
            <SlidersHorizontal />
            <select
              aria-label="Filter by status"
              value={status}
              onChange={e => setStatus(e.target.value)}
            >
              <option value="">All statuses</option>
              {['published', 'draft_changes', 'draft'].map(s => (
                <option key={s} value={s}>
                  {statuses[s]}
                </option>
              ))}
            </select>
          </div>
        </div>
        {status && (
          <button onClick={() => setStatus('')}>
            {statuses[status]} <X />
          </button>
        )}
        <nav aria-label="Entries">
          {filtered.map(e => (
            <button
              key={e.id}
              aria-current={e.id === selected?.id}
              onClick={() => {
                if (e.id === selected?.id && selected.id) setOpen(false);
                else if (leave()) select(e);
              }}
            >
              <span className="thumb">
                {demo && e.data.cover ? (
                  <Landscape small cover={String(e.data.cover)} />
                ) : (
                  <FileText />
                )}
              </span>
              <span>
                <b>{headline(model, e)}</b>
                <small>
                  <i className={e.status} />
                  {statuses[e.status]}
                </small>
              </span>
            </button>
          ))}
          {busy ? (
            <p>Loading…</p>
          ) : (
            !filtered.length && <p>{model ? 'No matching entries.' : 'No models available.'}</p>
          )}
          {cursor && <button onClick={() => !busy && load(model, cursor)}>Load more</button>}
        </nav>
        <footer>
          <span className="avatar">{actor.id[0].toUpperCase()}</span>
          <div>
            <b>{actor.id}</b>
            <small>{demo ? 'Local demo · temporary' : email || client.baseUrl.hostname}</small>
          </div>
          {demo ? (
            <button
              aria-label="Refresh entries"
              title="Refresh entries"
              className="icon"
              onClick={refresh}
            >
              <RefreshCw />
            </button>
          ) : (
            <button
              aria-label={email ? 'Sign out' : 'Disconnect'}
              title={email ? 'Sign out' : 'Disconnect'}
              className="icon"
              onClick={() => leave() && logout()}
            >
              <LogOut />
            </button>
          )}
        </footer>
      </aside>
      {error && (
        <div role="alert" className="global">
          {error}
          <button
            onClick={() => {
              setError('');
              if (model && leave()) void load(model);
            }}
          >
            Reload list
          </button>
        </div>
      )}
      {staging && (
        <Stage
          {...perms}
          {...staging}
          model={model}
          close={() => setStaging(undefined)}
          done={completed}
        />
      )}
      {selected ? (
        <Suspense fallback={<main className="blank">Opening editor…</main>}>
          <Editor
            token={token}
            openEntry={hub.openEntry}
            visual={visual}
            stage={intent => setStaging({ items: [selected], intent })}
            switching={switching}
            key={generation}
            item={selected}
            model={model}
            demo={demo}
            client={client}
            can={can}
            actor={actor}
            onDirty={setDirty}
            onWriting={setWriting}
            onSaved={saved}
            reload={refresh}
          />
        </Suspense>
      ) : (
        <main className="blank">
          {busy ? (
            'Loading entries…'
          ) : model ? (
            <>
              {canCreate && (
                <button className="primary" onClick={create}>
                  Create first entry
                </button>
              )}
              <button onClick={() => setOpen(true)} className="menu">
                Browse entries
              </button>
            </>
          ) : (
            'Create a model in the CMS to begin.'
          )}
        </main>
      )}
    </div>
  );
}
createRoot(document.getElementById('root')!).render(<App />);
