import { LinkContext, editUrl } from './destination';
import { isLayout } from './layout';
import { SDKBlocks } from './site-library';
import { HeaderMenu } from './header-menu';
import { useVisualReview, type Proposal } from './visual-review';
import { CompositionView } from './composition-view';
import { SiteBlocks } from './site-blocks';
import { containers, regions, isContainer } from './block-types';
import { BlockPreview } from './block-preview';
import { useEffect, useState, useContext } from 'react';
import { MountainSnow, Plus, Pencil, ExternalLink } from 'lucide-react';
import { siteHref, type SupaCMS } from '@supacms/client';
import {
  type ComponentSession,
  type InlineRichSession,
  mountPreviewDock,
  fieldAttributes,
  fieldSource,
} from '@supacms/client/preview';
import { type Item, type Schema, label, text, errorText } from './types';
import { Landscape } from './landscape';
import { ImageAsset } from './media';
import { formatted } from './fields';
import { ActiveWriter, inlinePosition } from './inline-writer';
import { PageSections } from './builder';
import { SiteSectionEditor, NewSiteSection } from './site-section';
import './site-demo.css';

/** Only mounted by the auto-authenticated ephemeral local demo. */
export function SiteDemo({
  client,
  id,
  route,
}: {
  client: SupaCMS;
  id: string;
  route: HTMLMetaElement | null;
}) {
  const { prettyPaths } = useContext(LinkContext);
  const proposal = route
    ? decodeURIComponent(route.dataset.proposal || '') || null
    : new URLSearchParams(location.search).get('proposal');
  const published = route
    ? route.dataset.mode === 'published'
    : !proposal && new URLSearchParams(location.search).get('published') === '1';
  const [entry, set] = useState<Item>(),
    [error, fail] = useState('');
  const [liveUrl, setLiveUrl] = useState<string>();
  useEffect(() => {
    if (published || proposal || !entry?.published_revision) return;
    const controller = new AbortController();
    client
      .content()
      .get(id, { signal: controller.signal })
      .then(page => {
        if (!controller.signal.aborted) setLiveUrl(siteHref(page.url));
      })
      .catch(() => {});
    return () => controller.abort();
  }, [client, id, entry, published, proposal]);
  const [info, setInfo] = useState<Proposal>();
  const [properties, configure] = useState<Record<string, Schema>>({});
  useEffect(() => {
    const ac = new AbortController();
    async function load() {
      if (published) return client.content().get(id, { signal: ac.signal });
      if (!proposal)
        return client.raw('get', '/v1/entries/{id}', { path: { id }, signal: ac.signal });
      const options = { path: { id: proposal }, signal: ac.signal };
      const review = await client.raw('get', '/v1/changesets/{id}/review', options);
      if (!review.valid || review.state !== 'proposed')
        throw Error(
          'This proposal is no longer available for preview. Check its review in Studio.',
        );
      const change = await client.raw('get', '/v1/changesets/{id}', options);
      setInfo({
        title: change.title || 'Proposal preview',
        operations: change.operations,
        edits: review.edits ?? [],
      });
      const op = change.operations.find((op: { entry: string }) => op.entry === id);
      if (!op) throw Error('This entry is not part of the proposal.');
      const item = {
        id,
        model: op.model,
        revision: op.expected_revision ?? 0,
        published_revision: null,
        status: 'draft',
        data: op.data,
      };

      return item;
    }
    load()
      .then(async e => {
        const contract = await client.raw('get', '/v1/models/{id}/contract', {
          path: { id: e.model },
          signal: ac.signal,
        });
        configure(contract.input_schema.properties.data.properties);
        set(e);
      })
      .catch(e => {
        if (!ac.signal.aborted) fail(errorText(e));
      });
    return () => ac.abort();
  }, [client, id, proposal, published]);
  const [blocks, editBlocks] = useState<{ key: string; session: ComponentSession }>();
  const [editing, edit] = useState<{ index: number; session: ComponentSession }>();
  const [notice, notify] = useState('');
  useEffect(() => {
    if (notice) {
      const timer = window.setTimeout(() => notify(''), 4000);
      return () => window.clearTimeout(timer);
    }
  }, [notice]);
  const [rich, setRich] = useState<{
    value: string;
    session?: InlineRichSession;
    position: number;
  }>();
  const [cover, changeCover] = useState<string>(),
    [category, changeCategory] = useState<string>();
  const article = entry?.model === 'articles';
  const lists = Object.entries(properties).filter(([, schema]) => isContainer(schema));
  useEffect(() => {
    if (!entry || proposal || published) return;
    function patch(expected_revision: number, changes: { field: string; value: string }[]) {
      return client.raw('patch', '/v1/entries/{id}', {
        path: { id },
        body: {
          expected_revision,
          operations: changes.map(({ field, value }) => ({
            op: 'set',
            path: field,
            value: article && field === '/sections' ? JSON.parse(value) : value,
          })),
        },
        idempotencyKey: crypto.randomUUID(),
      });
    }
    const endpoint = '/demo-preview/' + encodeURIComponent(id);
    return mountPreviewDock({
      endpoint,
      studioUrl: location.origin,
      context: {
        entry: id,
        mode: 'live',
        session: id,
        expires_at: new Date(Date.now() + 3600000).toISOString(),
      },
      inline: {
        revision: entry.revision,
        fields: article
          ? ['/title', '/summary', '/body']
          : Object.entries(properties)
              .filter(
                ([, s]) =>
                  s.type === 'string' &&
                  !s['x-cms-asset'] &&
                  !s['x-cms-reference'] &&
                  !s.enum &&
                  !s.format,
              )
              .map(([key]) => fieldSource(id, key).field),
        richText: article
          ? {
              '/sections': {
                value: text(entry.data.sections ?? []),
                render: (value, session) =>
                  setRich({ value, session, position: inlinePosition(session?.event) }),
              },
            }
          : undefined,
        components: {
          ...Object.fromEntries(
            (article ? regions.flatMap(region => containers(properties, region)) : lists).map(
              ([key]) => [
                fieldSource(id, key).field,
                (session: ComponentSession) => editBlocks({ key, session }),
              ],
            ),
          ),
          ...(article
            ? {
                '/layout': (session: ComponentSession) => {
                  const index = Number(
                    session.target.closest<HTMLElement>('[data-page-section]')?.dataset
                      .pageSection ?? -1,
                  );
                  notify('');
                  edit({ index, session });
                },
              }
            : {}),
        },
        studioFields: article ? ['/image'] : [],
        labels: article ? { '/title': 'Headline', '/body': 'Article text' } : undefined,
        choices: article
          ? {
              '/category': {
                value: text(entry.data.category),
                options: ['Field guide', 'Travel notes', 'Essay', 'Interview'],
                preview: changeCategory,
              },
              '/cover': {
                value: text(entry.data.cover),
                options: ['Alpine lake', 'Amber coast', 'Blue hour', 'Pine valley'],
                preview: changeCover,
              },
            }
          : undefined,
        save: ({ expected_revision, field, value }) => patch(expected_revision, [{ field, value }]),
        saveBatch: ({ expected_revision, changes }) => patch(expected_revision, changes),
      },
    });
  }, [entry, client, id, properties, proposal, published]);
  const {
    cards,
    bar,
    data: d,
    snapshots,
  } = useVisualReview(
    client,
    proposal,
    info,
    entry,
    article
      ? [
          'category',
          'title',
          'summary',
          'cover',
          'image',
          ...containers(properties, 'lead').map(([k]) => k),
          'body',
          'sections',
          ...containers(properties, 'body').map(([k]) => k),
          ...containers(properties, 'wide').map(([k]) => k),
          'layout',
          ...containers(properties, 'end').map(([k]) => k),
        ]
      : Object.keys(properties),
    lists.filter(([, s]) => s.items?.['x-cms-ui']?.widget === 'registered-block').map(([k]) => k),
  );
  if (!entry) return <main className="siteDemo">{error || 'Opening preview…'}</main>;
  const attrs = (key: string) => fieldAttributes(fieldSource(id, key));

  const renderContainers = (region: string) => {
    return (article ? containers(properties, region) : lists.filter(([key]) => key === region)).map(
      ([key, schema]) => {
        const rows = d[key];
        const name = schema.title || label(key);
        const full = Array.isArray(rows) && rows.length >= (schema.maxItems ?? Infinity);
        return (
          <div key={key} className="siteBlocks" {...attrs(key)}>
            {published ? (
              <SDKBlocks
                schema={schema}
                value={rows}
                client={client}
                page={{ id: entry.id, model: entry.model, revision: entry.revision, field: key }}
              />
            ) : blocks?.key === key ? (
              <SiteBlocks
                client={client}
                entry={entry}
                session={blocks.session}
                field={key}
                schema={schema}
                done={() => editBlocks(undefined)}
              />
            ) : (
              <>
                {Array.isArray(rows) &&
                  (schema.items?.['x-cms-ui']?.widget === 'registered-block' ? (
                    <CompositionView
                      snapshots={snapshots}
                      page={
                        published
                          ? { id: entry.id, revision: entry.revision, field: key }
                          : undefined
                      }
                      reviewRow={row => cards(key, row)}
                      schema={schema}
                      client={client}
                      value={rows}
                    />
                  ) : (
                    <BlockPreview client={client} rows={rows} />
                  ))}
                {cards(key)}
                {!published && !proposal && !editing && !blocks && !full && (
                  <button className="siteAddBlock" type="button">
                    <Plus size={16} />
                    {key === 'blocks' ? 'Add block' : 'Add to ' + name}
                  </button>
                )}
              </>
            )}
          </div>
        );
      },
    );
  };
  function finishSection(message?: string) {
    edit(undefined);
    notify(message ?? '');
  }
  const header = (
    <div className="siteMast">
      <div className="mast">
        <MountainSnow /> Ridgeline
      </div>
      {id !== 'settings' && (
        <HeaderMenu
          client={client}
          published={published}
          editable={!published && !proposal && !editing && !blocks}
          snapshot={snapshots.get('settings')}
        />
      )}
      {!proposal && (published || liveUrl) && (
        <a
          className="siteMode"
          href={published ? editUrl(id, prettyPaths) : liveUrl}
          aria-label={published ? 'Edit draft' : 'View published page'}
        >
          {published ? <Pencil size={15} /> : <ExternalLink size={15} />}
          <span>{published ? 'Edit draft' : 'View published page'}</span>
        </a>
      )}
    </div>
  );
  if (!article)
    return (
      <main className="siteDemo">
        {bar}
        {header}
        <div className="copy">
          <h1>{label(entry.model)}</h1>
          {Object.entries(properties).map(([key, schema]) => {
            if (isContainer(schema)) return renderContainers(key);
            const value = d[key];
            return (
              <section key={key}>
                <h2>{schema.title || label(key)}</h2>
                {isLayout(schema) ? (
                  published ? (
                    <SDKBlocks
                      client={client}
                      value={value}
                      page={{ id, revision: entry.revision, field: key }}
                    />
                  ) : (
                    <PageSections client={client} snapshots={snapshots} value={value} />
                  )
                ) : schema['x-cms-asset'] && value ? (
                  <ImageAsset client={client} id={text(value)} />
                ) : schema['x-cms-richtext'] && Array.isArray(value) ? (
                  formatted(value)
                ) : (
                  <p {...attrs(key)}>{text(value)}</p>
                )}
                {cards(key)}
              </section>
            );
          })}
        </div>
      </main>
    );
  return (
    <main className="siteDemo">
      {bar}
      {header}
      <section className="siteLead">
        <div className="printTitle">
          <strong {...attrs('category')}>{category ?? text(d.category)}</strong>
          {cards('category')}
          <h1 {...attrs('title')}>{text(d.title)}</h1>
          {cards('title')}
          <p {...attrs('summary')}>{text(d.summary)}</p>
          {cards('summary')}
        </div>
        <div>
          <div className="siteCover" {...attrs(d.image ? 'image' : 'cover')}>
            {d.image ? (
              <ImageAsset client={client} id={text(d.image)} />
            ) : (
              <Landscape cover={cover ?? text(d.cover)} />
            )}
          </div>
          {cards('image')}
          {cards('cover')}
        </div>
      </section>
      <div className="copy">
        {renderContainers('lead')}
        <p {...attrs('body')}>{text(d.body)}</p>
        {cards('body')}
        {Array.isArray(d.sections) && d.sections.length > 0 && (
          <div {...attrs('sections')}>
            {rich?.session ? (
              <ActiveWriter
                client={client}
                position={rich.position}
                close={rich.session.cancel}
                value={rich.value}
                change={value => {
                  rich.session!.change(value);
                  setRich({ ...rich, value });
                }}
              />
            ) : (
              formatted(rich ? JSON.parse(rich.value) : d.sections)
            )}
          </div>
        )}
        {cards('sections')}
        {renderContainers('body')}
      </div>

      <div className="wideRegion" id="composition">
        {renderContainers('wide')}
      </div>
      <div className="siteLayout" {...attrs('layout')}>
        {notice && (
          <div className="sectionNotice" role="status">
            {notice}
          </div>
        )}
        {published ? (
          <SDKBlocks
            value={d.layout}
            client={client}
            page={{ id: entry.id, revision: entry.revision, field: 'layout' }}
          />
        ) : (
          <PageSections
            published={published}
            client={client}
            snapshots={snapshots}
            value={d.layout}
            renderSection={(row, source, content) => (
              <div
                className="siteSection"
                data-review-entry={source.entry}
                data-page-section={source.index}
              >
                {editing?.index === source.index ? (
                  <SiteSectionEditor
                    client={client}
                    session={editing.session}
                    row={row}
                    source={source}
                    entry={entry}
                    done={finishSection}
                  />
                ) : (
                  <>
                    {content}
                    {!published && !proposal && !editing && !blocks && (
                      <button
                        type="button"
                        className="editSiteSection"
                        aria-label={
                          (source.entry ? 'Edit shared section ' : 'Edit section ') +
                          (source.index + 1)
                        }
                      >
                        <span>{source.entry ? 'Shared · Edit' : 'Edit section'}</span>
                      </button>
                    )}
                  </>
                )}
              </div>
            )}
          />
        )}
        {editing?.index === -1 ? (
          <NewSiteSection
            client={client}
            session={editing.session}
            entry={entry}
            done={finishSection}
          />
        ) : (
          !published &&
          !proposal &&
          !editing &&
          !blocks &&
          (!Array.isArray(d.layout) || d.layout.length < 50) && (
            <button className="siteAddBlock" type="button">
              <Plus size={16} />
              Add section
            </button>
          )
        )}
      </div>
      {cards('layout')}
      <div className="copy">{renderContainers('end')}</div>
    </main>
  );
}
