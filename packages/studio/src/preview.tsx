import { useContext } from 'react';
import { editUrl, LinkContext } from './destination';
import { CompositionView, type BlockTarget } from './composition-view';
import { containers, isContainer } from './block-types';
import type { Schema } from './types';
import { BlockPreview } from './block-preview';
import { PageCanvas, SectionPreview } from './builder';
import { sharedSectionsModel } from './layout';
import { InlineWriter } from './inline-writer';
import { ImageAsset } from './media';
import { formatted } from './fields';
import { useEffect, useState, type ReactNode } from 'react';
import { fieldAttributes, fieldSource } from '@supacms/client/preview';
import { ArrowLeft, Monitor, Smartphone, MousePointer2, MountainSnow } from 'lucide-react';
import { type Data, type Item, text, label } from './types';
import type { SupaCMS } from '@supacms/client';
import { errorText } from './types';
import { Landscape } from './landscape';

export function Preview({
  inline,
  onEdit,
  layouts = [],
  properties = {},
  layoutLimits,
  richKeys = [],
  section,
  moveSection,
  readOnly,
  client,
  allowLaunch,
  dirty,
  data,
  item,
  keys,
  demo,
  visible,
  close,
  focus,
}: {
  properties?: Record<string, Schema>;
  layouts?: string[];
  layoutLimits?: Record<string, number | undefined>;
  richKeys?: string[];
  section?: { name: string; id: string };
  moveSection?: (key: string) => ((value: string, id?: string) => void) | undefined;
  onEdit?: (key: string) => void;
  inline?: (key: string) => ((value: string) => void) | undefined;
  readOnly?: boolean;
  client: SupaCMS;
  allowLaunch: boolean;
  dirty: boolean;
  data: Data;
  item: Item;
  keys: string[];
  demo: boolean;
  visible: boolean;
  close: () => void;
  focus: string;
}) {
  const { prettyPaths } = useContext(LinkContext);
  const [phone, setPhone] = useState(false);
  const story = demo && item.model === 'articles';
  function composition(key: string) {
    const schema = properties[key];
    const write = moveSection?.(key);
    const source = fieldSource(item.id, key);
    const id = 'field-' + source.field;
    const rows = data[key];
    function select(hit?: BlockTarget) {
      document.dispatchEvent(new CustomEvent('supacms:inspect', { detail: source }));
      requestAnimationFrame(() => {
        if (hit)
          document.dispatchEvent(
            new CustomEvent('supacms:focus-block', { detail: { ...hit, id } }),
          );
        if (!hit) {
          const button = document.getElementById(id);
          if (button?.getAttribute('aria-expanded') !== 'true') button?.click();
        }
      });
    }
    return (
      <div key={key} className="compositionCanvas">
        <CompositionView
          schema={schema}
          client={client}
          value={rows}
          choose={write ? select : undefined}
          change={write ? next => write(text(next)) : undefined}
        />
        {write && (!Array.isArray(rows) || rows.length < (schema.maxItems ?? Infinity)) && (
          <button type="button" className="canvasAdd" onClick={() => select()}>
            + Add to {schema.title || label(key)}
          </button>
        )}
      </div>
    );
  }
  function renderContainers(region: string) {
    return containers(properties, region).map(([key, schema]) =>
      schema.items?.['x-cms-ui']?.widget === 'registered-block' ? (
        composition(key)
      ) : Array.isArray(data[key]) && data[key].length ? (
        <div key={key}>{mark(key, <BlockPreview client={client} rows={data[key]} />)}</div>
      ) : null,
    );
  }
  function canvas(key: string) {
    return (
      <PageCanvas
        key={key}
        limit={layoutLimits?.[key]}
        client={client}
        value={data[key]}
        active={focus === key && section?.name === key ? section.id : undefined}
        change={moveSection?.(key)}
        choose={
          readOnly
            ? undefined
            : index => {
                const source = fieldSource(item.id, key);
                document.dispatchEvent(
                  new CustomEvent('supacms:inspect', {
                    detail: { ...source, field: source.field + '/' + index },
                  }),
                );
              }
        }
      />
    );
  }
  function mark(key: string, children: ReactNode) {
    if (readOnly) return <span>{children}</span>;
    const edit = inline?.(key);
    if (edit && richKeys.includes(key))
      return (
        <InlineWriter
          fieldId={'inline-' + fieldSource(item.id, key).field}
          focus={() => onEdit?.(key)}
          client={client}
          value={text(data[key])}
          change={edit}
        />
      );
    if (edit)
      return (
        <textarea
          className="inplace"
          onFocus={() => onEdit?.(key)}
          aria-label={'Inline ' + label(key)}
          rows={key === 'body' ? 7 : key === 'summary' ? 3 : 1}
          value={text(data[key])}
          onChange={e => edit(e.target.value)}
          placeholder={label(key)}
        />
      );
    const source = fieldSource(item.id, key);
    return (
      <button
        type="button"
        className={'mark ' + (key === focus ? 'selected' : '')}
        {...fieldAttributes(source)}
        aria-label={'Edit ' + label(key)}
        title={'Edit ' + label(key)}
        onClick={e =>
          e.currentTarget.dispatchEvent(
            new CustomEvent('supacms:inspect', { detail: source, bubbles: true }),
          )
        }
      >
        {children}
      </button>
    );
  }
  return (
    <section className={'preview ' + (visible ? '' : 'hide-small')}>
      <div className="toolbar">
        {!readOnly && (
          <button className="back icon" aria-label="Back to fields" onClick={close}>
            <ArrowLeft />
          </button>
        )}
        <b>
          <i className="published" />
          {readOnly ? 'Read-only preview' : story ? 'Live preview' : 'Field preview'}
        </b>
        <div className="devices">
          <button
            className="icon"
            aria-pressed={!phone}
            onClick={() => setPhone(false)}
            aria-label="Desktop preview"
          >
            <Monitor />
          </button>
          <button
            className="icon"
            aria-pressed={phone}
            onClick={() => setPhone(true)}
            aria-label="Mobile preview"
          >
            <Smartphone />
          </button>
        </div>
      </div>
      {demo && item.id && !readOnly && (
        <div className="launch">
          <button
            disabled={dirty}
            onClick={() =>
              window.open(editUrl(item.id, prettyPaths), '_blank', 'noopener,noreferrer')
            }
          >
            {dirty ? 'Save before opening site' : 'Open site'}
          </button>
        </div>
      )}
      {allowLaunch && <Launch client={client} id={item.id} dirty={dirty} />}
      <div className="paperSpace">
        <article className={phone ? 'phone' : ''}>
          {story ? (
            <>
              <div className="mast">
                <MountainSnow />
                Ridgeline
              </div>
              <div className="art">
                {data.image
                  ? mark('image', <ImageAsset client={client} id={String(data.image)} />)
                  : mark('cover', <Landscape cover={String(data.cover)} />)}
              </div>
              <div className="story">
                <div className="category">
                  {mark('category', text(data.category) || 'Category')}
                </div>
                <h2>{mark('title', text(data.title) || 'Untitled article')}</h2>
                <div className="summary">
                  {mark('summary', text(data.summary) || 'Add a summary')}
                </div>
                {renderContainers('lead')}
                <div className="body">{mark('body', text(data.body) || 'Write your story')}</div>
                {(Array.isArray(data.sections) || inline?.('sections')) &&
                  mark('sections', formatted(data.sections))}
                {renderContainers('body')}
              </div>
              {renderContainers('wide')}
              {layouts.map(canvas)}
              <div className="story">{renderContainers('end')}</div>
            </>
          ) : (
            <div className="generic">
              {keys.map(key =>
                properties[key]?.items?.['x-cms-ui']?.widget === 'registered-block' ? (
                  composition(key)
                ) : layouts.includes(key) ? (
                  canvas(key)
                ) : (
                  <section key={key}>
                    <small>{label(key)}</small>
                    {mark(
                      key,
                      item.model === sharedSectionsModel.id && key === 'section' ? (
                        <SectionPreview value={data[key]} client={client} />
                      ) : properties[key] &&
                        isContainer(properties[key]) &&
                        Array.isArray(data[key]) ? (
                        <BlockPreview client={client} rows={data[key]} />
                      ) : Array.isArray(data[key]) && data[key][0]?._type === 'block' ? (
                        formatted(data[key])
                      ) : (
                        text(data[key]) || '—'
                      ),
                    )}
                  </section>
                ),
              )}
            </div>
          )}
        </article>
      </div>
      {!readOnly && (
        <div className="hint">
          <MousePointer2 />{' '}
          {inline
            ? 'Edit text here, then save your draft'
            : 'Click a field in the preview to edit it'}
        </div>
      )}
    </section>
  );
}

function Launch({ client, id, dirty }: { client: SupaCMS; id: string; dirty: boolean }) {
  const [targets, setTargets] = useState<string[]>([]),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    const ac = new AbortController();
    client
      .raw('get', '/v1/preview-targets', { signal: ac.signal })
      .then(page => setTargets(page.items.map((t: { id: string }) => t.id)))
      .catch(e => {
        if (!ac.signal.aborted) setError(errorText(e));
      });
    return () => ac.abort();
  }, [client]);
  async function launch(form: FormData) {
    const popup = window.open('about:blank', '_blank');
    if (!popup) {
      setError('Allow pop-ups to open this preview.');
      return;
    }
    popup.opener = null;
    setBusy(true);
    setError('');
    try {
      const result = await client.raw('post', '/v1/preview-sessions', {
        body: { entry: id, target: form.get('target'), mode: form.get('mode') },
      });
      popup.location.replace(result.launch_url);
    } catch (e) {
      popup.close();
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      {targets.length > 0 && (
        <form
          className="launch"
          onSubmit={e => {
            e.preventDefault();
            void launch(new FormData(e.currentTarget));
          }}
        >
          <select name="target" aria-label="Preview site">
            {targets.map(t => (
              <option key={t}>{t}</option>
            ))}
          </select>
          <select name="mode" aria-label="Preview type">
            <option value="live">Live</option>
            <option value="snapshot">Snapshot</option>
          </select>
          <button disabled={busy || dirty}>{dirty ? 'Save first' : 'Open site'}</button>
        </form>
      )}
      {error && <div role="alert">{error}</div>}
    </>
  );
}
