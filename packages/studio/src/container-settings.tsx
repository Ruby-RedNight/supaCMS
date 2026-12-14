import { BlockDesigner, designedBlocks } from './block-designer';
import { useState } from 'react';
import {
  blockContainer,
  createBlockRegistry,
  registeredBlockFields,
  blockKinds,
  type BlockKind,
  type BlockContainerOptions,
} from '@supacms/client';
import { label, type Schema } from './types';

function limits(data: FormData, prefix: string): BlockContainerOptions {
  const number = (key: string) =>
    data.get(prefix + key) ? Number(data.get(prefix + key)) : undefined;
  return {
    allow: data.getAll(prefix + 'allow') as BlockKind[],
    minItems: number('min'),
    maxItems: number('max'),
    title: String(data.get(prefix + 'title') || '').trim() || undefined,
  };
}
export function configuredContainer(data: FormData, key: string): Schema {
  const options = limits(data, '');
  const child = limits(data, 'child');
  return blockContainer({
    ...options,
    title: options.title || label(key),
    region: String(data.get('region')),
    children: data.has('groups') ? { ...child, title: child.title || 'Group blocks' } : undefined,
  });
}
export type RegistrySource = { name: string; schema: Schema };
export function registeredContainer(
  data: FormData,
  key: string,
  sources: RegistrySource[],
): Schema {
  const source = sources[Number(data.get('source'))]?.schema.items;
  const allow = data.getAll('allow').map(String);
  const definitions = allow.map(id => {
    const def = registeredBlockFields(source, id);
    if (!def) throw Error('Block definition unavailable. Refresh the model and try again.');
    return def;
  });
  for (const definition of designedBlocks(data)) {
    definitions.push(definition);
    allow.push(definition.id);
  }
  const { minItems, maxItems, title } = limits(data, '');
  return createBlockRegistry(definitions).container({
    allow,
    title: title || label(key),
    minItems,
    maxItems,
    region: String(data.get('region')),
  });
}
function Rules({
  prefix,
  schema,
  source,
  blank,
}: {
  blank?: boolean;
  prefix: string;
  schema?: Schema;
  source?: Schema;
}) {
  const choices =
    source?.items?.['x-cms-ui']?.blocks ?? blockKinds.map(id => ({ id, name: label(id) }));
  const allowed = schema?.items?.properties?.kind?.enum ?? choices.map(c => c.id);
  return (
    <>
      <label>
        {prefix ? 'Group list label' : 'Container label'}
        <input name={prefix + 'title'} defaultValue={schema?.title} />
      </label>
      {!blank && (
        <fieldset>
          <legend>Allowed blocks</legend>
          {choices.map(({ id: kind, name }) => (
            <label key={kind}>
              <input
                type="checkbox"
                name={prefix + 'allow'}
                value={kind}
                defaultChecked={allowed.includes(kind)}
              />
              {name}
            </label>
          ))}
        </fieldset>
      )}
      <div className="containerCounts">
        <label>
          Minimum
          <input type="number" min={0} defaultValue={schema?.minItems ?? 0} name={prefix + 'min'} />
        </label>
        <label>
          Maximum
          <input
            type="number"
            min={1}
            defaultValue={schema?.maxItems}
            placeholder="No limit"
            name={prefix + 'max'}
          />
        </label>
      </div>
    </>
  );
}

export function ContainerSettings({
  schema,
  demo,
  sources,
}: {
  schema?: Schema;
  demo: boolean;
  sources?: RegistrySource[];
}) {
  const [index, select] = useState(0);
  const source = sources?.[index]?.schema;
  const child = schema?.items?.properties?.children;
  const [nested, set] = useState(!!child);
  return (
    <div className="containerSettings">
      {!!sources?.length && (
        <label>
          Block definitions
          <select name="source" value={index} onChange={e => select(Number(e.target.value))}>
            {sources.map((s, i) => (
              <option key={i} value={i}>
                {s.name}
              </option>
            ))}
          </select>
          <small>Copies this model version’s definitions, including nested placement rules.</small>
        </label>
      )}
      <Rules prefix="" schema={schema} source={source} key={index} blank={sources?.length === 0} />
      {sources && (
        <BlockDesigner key={sources.length === 0 ? 'blank' : 'mix'} blank={sources.length === 0} />
      )}
      <label>
        Template region
        {demo ? (
          <select
            name="region"
            defaultValue={schema?.['x-cms-ui']?.region || (source ? 'wide' : 'body')}
          >
            <option value="lead">Before article text</option>
            <option value="body">After article text</option>
            <option value="wide">Full width before page sections</option>
            <option value="end">After page sections</option>
          </select>
        ) : (
          <input
            name="region"
            defaultValue={schema?.['x-cms-ui']?.region}
            placeholder="Optional region name"
          />
        )}
      </label>
      {!sources && (
        <label className="allowGroup">
          <input
            type="checkbox"
            name="groups"
            checked={nested}
            onChange={e => set(e.target.checked)}
          />
          Allow groups of blocks
        </label>
      )}
      {!sources && nested && (
        <div className="childRules">
          <Rules prefix="child" schema={child} />
        </div>
      )}
    </div>
  );
}
