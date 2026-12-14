import { useState } from 'react';
import { compositionBlocks, kinds, destinationSchema } from '@supacms/client/blocks';
import { label } from './types';

const reserved = new Set<string>([
  ...kinds,
  'heading',
  'group',
  'shared',
  'product-grid',
  ...compositionBlocks().map(b => b.id),
]);
const types = {
  Text: { type: 'string' },
  Link: destinationSchema,
  Number: { type: 'number' },
  Integer: { type: 'integer' },
  Boolean: { type: 'boolean' },
  Image: { type: 'string', 'x-cms-asset': true },
  'Rich text': { 'x-cms-richtext': true },
};

export function designedBlocks(data: FormData) {
  const read = (name: string) => String(data.get(name) ?? '').trim();
  return data.getAll('design').map(index => {
    const id = read(index + '.id'),
      name = read(index + '.name');
    if (reserved.has(id))
      throw Error('The block ID “' + id + '” is reserved for a built-in block.');
    const required: string[] = [];
    const fields: Record<string, Record<string, unknown>> = {};
    for (const field of data.getAll(index + '.property')) {
      const key = read(field + '.key');
      if (key in fields || key === 'kind')
        throw Error('Duplicate or reserved property “' + key + '”.');
      const type = read(field + '.type') as keyof typeof types;
      fields[key] = { ...types[type], title: read(field + '.title') || label(key) };
      if (data.has(field + '.required')) required.push(key);
    }
    return { id, name, fields, required };
  });
}
function Design({ id, remove }: { id: string; remove?: () => void }) {
  const [keys, set] = useState(['property-' + id]);
  return (
    <section className="blockDesign">
      <input type="hidden" name="design" value={id} />
      <div className="commands">
        <strong>Custom block</strong>
        {remove && (
          <button type="button" onClick={remove}>
            Remove block
          </button>
        )}
      </div>
      <div className="containerCounts">
        <label>
          Block name
          <input name={id + '.name'} required placeholder="Event card" />
        </label>
        <label>
          Block ID
          <input
            name={id + '.id'}
            required
            pattern="[A-Za-z][A-Za-z0-9_\-]*"
            maxLength={80}
            placeholder="event-card"
          />
        </label>
      </div>
      {keys.map((key, i) => (
        <div key={key} className="designProperty">
          <input type="hidden" name={id + '.property'} value={key} />
          <label>
            Property ID
            <input
              name={key + '.key'}
              pattern="[A-Za-z][A-Za-z0-9_]*"
              required
              placeholder="venue"
            />
          </label>
          <label>
            Property label
            <input name={key + '.title'} placeholder="Venue" />
          </label>
          <label>
            Property type
            <select name={key + '.type'}>
              {Object.keys(types).map(t => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </label>
          <label className="allowGroup">
            <input type="checkbox" name={key + '.required'} />
            Required property
          </label>
          {keys.length > 1 && (
            <button
              type="button"
              aria-label={'Remove property ' + (i + 1)}
              onClick={() => set(keys.filter(k => k !== key))}
            >
              Remove
            </button>
          )}
        </div>
      ))}
      <button type="button" onClick={() => set([...keys, crypto.randomUUID()])}>
        Add property
      </button>
    </section>
  );
}
export function BlockDesigner({ blank }: { blank: boolean }) {
  const [ids, set] = useState<string[]>(blank ? ['first'] : []);
  return (
    <div>
      {ids.map(id => (
        <Design
          key={id}
          id={id}
          remove={blank && ids.length === 1 ? undefined : () => set(ids.filter(k => k !== id))}
        />
      ))}
      <button type="button" onClick={() => set([...ids, crypto.randomUUID()])}>
        {ids.length ? 'Define another block' : 'Define a custom block'}
      </button>
    </div>
  );
}
