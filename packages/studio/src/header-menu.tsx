import { LinkContext } from './destination';
import { useEffect, useState, useContext, useId, useRef } from 'react';
import { headerMenuSchema, type SupaCMS } from '@supacms/client';
import { Pencil, Menu, X } from 'lucide-react';
import { SiteBlocks } from './site-blocks';
import { LibraryBlock } from './site-library';
import { rowsOf } from './structured-slots';
import { type Item, errorText } from './types';

export function HeaderMenu({
  client,
  published,
  editable,
  snapshot,
}: {
  client: SupaCMS;
  published: boolean;
  editable: boolean;
  snapshot?: Item | null;
}) {
  const { models } = useContext(LinkContext);
  const schema =
    models.find(m => m.id === 'settings')?.schema.properties?.navigation ?? headerMenuSchema;
  const [item, set] = useState<Item>(),
    [version, reload] = useState(0),
    [error, fail] = useState('');
  const [expanded, expand] = useState(false);
  const menuId = useId();
  const toggle = useRef<HTMLButtonElement>(null);
  const [target, edit] = useState<Element>();
  useEffect(() => {
    if (snapshot !== undefined) return;
    const controller = new AbortController();
    client
      .raw('get', published ? '/v1/content/{id}' : '/v1/entries/{id}', {
        path: { id: 'settings' },
        signal: controller.signal,
      })
      .then(value => {
        if (!controller.signal.aborted) set(value);
      })
      .catch(e => {
        if (!controller.signal.aborted && e.status !== 404) fail(errorText(e));
      });
    return () => controller.abort();
  }, [client, published, version, snapshot]);
  const entry = snapshot === undefined ? item : snapshot;
  if (!entry) return editable && error ? <div role="alert">{error}</div> : null;
  const menu = rowsOf(entry.data.navigation)?.[0];
  if (target)
    return (
      <div className="siteBlocks">
        <p>
          Shared header · Saving updates the draft menu on every page. Publish Site settings to make
          it live.
        </p>
        <SiteBlocks
          client={client}
          entry={entry}
          field="navigation"
          schema={schema}
          session={{
            target,
            revision: entry.revision,
            active: () => true,
            close: revision => {
              if (revision) {
                set(undefined);
                reload(v => v + 1);
              }
            },
          }}
          done={() => edit(undefined)}
        />
      </div>
    );
  if (!menu && !editable) return null;
  return (
    <>
      <button
        className="siteMenuToggle"
        ref={toggle}
        type="button"
        aria-expanded={expanded}
        onKeyDown={e => {
          if (e.key === 'Escape') expand(false);
        }}
        aria-controls={menuId}
        onClick={() => expand(!expanded)}
      >
        {expanded ? <X size={18} /> : <Menu size={18} />} Menu
      </button>
      <div
        className="siteHeaderMenu"
        id={menuId}
        data-expanded={expanded}
        onKeyDown={e => {
          if (expanded && e.key === 'Escape' && !e.defaultPrevented) {
            expand(false);
            toggle.current?.focus();
          }
        }}
        data-review-entry="settings"
        data-composition-key={menu?._key}
      >
        {menu && (
          <LibraryBlock
            row={menu}
            client={client}
            page={
              published
                ? { id: entry.id, revision: entry.revision, field: 'navigation' }
                : undefined
            }
          />
        )}
        {editable && (
          <button type="button" onClick={e => edit(e.currentTarget)}>
            <Pencil size={14} />
            {menu ? 'Edit menu' : 'Add menu'}
          </button>
        )}
      </div>
    </>
  );
}
