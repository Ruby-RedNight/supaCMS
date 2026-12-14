import { useState } from 'react';
import { ChevronRight, Plus } from 'lucide-react';
import { headerMenuSchema, registeredBlockFields, siteHref, type Entry } from '@supacms/client';
import { fieldSource } from '@supacms/client/preview';
import { usePage, type Hub } from './hub';
import { Modal } from './releases';
import { rowsOf } from './structured-slots';
import { errorText, headline, label, statuses, text, type Item, type Model } from './types';

type Props = {
  hub: Hub;
  open: (model: Model, id: string, path: string) => void;
  start: (model: Model, name?: string) => void;
};
function menuFields(model: Model) {
  return Object.entries(model.schema.properties ?? {}).filter(([, s]) =>
    registeredBlockFields(s.items, 'navigation'),
  );
}

function MenuList({ model, hub, open, start }: Props & { model: Model }) {
  const feed = usePage<Item>(hub.client, '/v1/entries', { model: model.id });
  const fields = menuFields(model);
  return (
    <>
      {feed.rows.flatMap(item =>
        fields.map(([key, schema]) => {
          const menus = rowsOf(item.data[key])?.filter(r => r.kind === 'navigation') ?? [];
          if (!menus.length && model.kind !== 'singleton') return null;
          return (
            <button
              className="feedRow"
              key={item.id + ':' + key}
              onClick={() => open(model, item.id, fieldSource(item.id, key).field)}
            >
              <span>
                <b>
                  {menus.length
                    ? menus.map(m => text(m.label) || 'Navigation menu').join(', ')
                    : 'Add menu to ' + (schema.title || label(key))}
                </b>
                <small>
                  {model.title || model.id} ·{' '}
                  {model.kind === 'singleton' ? schema.title || label(key) : headline(model, item)}
                </small>
                {menus.map(menu => (
                  <small key={menu._key}>
                    {rowsOf(menu.items)
                      ?.map(i => text(i.label) + (i.kind === 'submenu' ? ' ▾' : ''))
                      .join('  ·  ')}
                  </small>
                ))}
              </span>
              <span className="badge">{statuses[item.status] || item.status}</span>
              <ChevronRight />
            </button>
          );
        }),
      )}
      {!feed.busy &&
        !feed.rows.length &&
        !feed.tail &&
        model.kind === 'singleton' &&
        hub.can('content:write') && (
          <button className="feedRow" onClick={() => start(model)}>
            Set up {model.title || model.id}
            <ChevronRight />
          </button>
        )}
      {feed.tail}
    </>
  );
}

function DemoSiteLink({ hub }: { hub: Hub }) {
  const { rows } = usePage<Entry>(hub.client, '/v1/content', { model: 'articles' });
  const page = rows.find(row => row.id === 'story-0') ?? rows.find(row => siteHref(row.url));
  const url = siteHref(page?.url);
  return url ? (
    <a href={url} target="_blank" rel="noopener noreferrer">
      View published site
    </a>
  ) : null;
}

export function Navigation(props: Props) {
  const { hub: h, start } = props;
  const [creating, show] = useState(false),
    [busy, wait] = useState(false),
    [error, fail] = useState('');
  const canCreate = h.can('schema:write') && h.can('content:write') && !h.actor.policy?.read_fields;
  const models = h.models.filter(m => menuFields(m).length);
  const shared = models.filter(m => m.kind === 'singleton'),
    pages = models.filter(m => m.kind !== 'singleton');
  const list = (models: Model[]) =>
    models.map(model => <MenuList key={model.id} {...props} model={model} />);
  async function create(form: FormData) {
    const title = String(form.get('title')).trim(),
      id = String(form.get('id')).trim();
    if (!title) return fail('Enter a name for the menu.');
    fail('');
    wait(true);
    try {
      const model = await h.client.raw('post', '/v1/models', {
        body: {
          id,
          title,
          kind: 'singleton',
          delivery: 'public',
          schema: {
            type: 'object',
            additionalProperties: false,
            required: ['navigation'],
            properties: { navigation: { ...headerMenuSchema, title, minItems: 1 } },
          },
        },
        idempotencyKey: crypto.randomUUID(),
      });
      start(model, title);
    } catch (e) {
      fail(errorText(e));
      wait(false);
    }
  }
  return (
    <>
      <div className="heading">
        <h1>Navigation</h1>
        {canCreate && (
          <button
            className="primary"
            onClick={() => {
              fail('');
              show(true);
            }}
          >
            <Plus />
            New shared menu
          </button>
        )}
      </div>
      <h2>Shared menus</h2>
      <p>
        Open a menu to edit links, add dropdowns or drag items into order. Save a draft, then
        publish the entry to update every page that uses it. Publishing also includes other changes
        to the same entry. {h.demo && <DemoSiteLink hub={h} />}
      </p>
      {shared.length ? (
        list(shared)
      ) : (
        <p>
          No shared menus are visible.{' '}
          {canCreate
            ? 'Choose New shared menu to create a singleton for your header or footer.'
            : 'Ask a project administrator to set up a shared menu or grant access to an existing one.'}
        </p>
      )}
      {pages.length > 0 && (
        <>
          <h2>Page menus</h2>
          <p>
            Choose an entry below to edit its menu. To add one, open a page and choose Navigation
            menu in a supported block list.
          </p>
          {list(pages)}
        </>
      )}
      {creating && (
        <Modal title="New shared menu" busy={busy} close={() => show(false)}>
          <form
            onSubmit={e => {
              e.preventDefault();
              void create(new FormData(e.currentTarget));
            }}
          >
            <label>
              Menu name
              <input name="title" placeholder="Footer links" required maxLength={90} />
            </label>
            <label>
              Model ID
              <input
                name="id"
                placeholder="footer"
                required
                pattern="[a-z][a-z0-9_]*"
                maxLength={64}
              />
            </label>
            <p>
              This creates a public singleton model with a navigation field. Edit its links and
              publish the entry, then use the model ID in your site layout.
            </p>
            {error && <p role="alert">{error}</p>}
            <div className="dialogActions">
              <button disabled={busy} type="button" onClick={() => show(false)}>
                Cancel
              </button>
              <button disabled={busy} className="primary">
                Create model and edit menu
              </button>
            </div>
          </form>
        </Modal>
      )}
    </>
  );
}
