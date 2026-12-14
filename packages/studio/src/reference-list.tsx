import { useState } from 'react';
import type { SupaCMS } from '@supacms/client';
import { ArrowDown, ArrowUp, Plus, Trash2, X } from 'lucide-react';
import { usePage } from './hub';
import { text, type Item, type Schema } from './types';

type Props = {
  client: SupaCMS;
  disabled: boolean;
  schema: Schema;
  name: string;
  model: string;
  id: string;
  values: string[];
  change: (values: string[]) => void;
};

function title(entry: Item) {
  return text(entry.data.title || entry.data.name || entry.id);
}
export function ReferenceList({
  client,
  disabled,
  schema,
  name,
  model,
  id,
  values,
  change,
}: Props) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const entries = usePage<Item>(client, '/v1/entries', { model });
  const available = entries.rows.filter(
    e =>
      (!schema.uniqueItems || !values.includes(e.id)) &&
      (title(e) + ' ' + e.id).toLowerCase().includes(search.trim().toLowerCase()),
  );
  const full = values.length >= (schema.maxItems ?? Infinity);
  function move(i: number, j: number) {
    const next = [...values];
    next.splice(j, 0, ...next.splice(i, 1));
    change(next);
  }
  return (
    <div className="referenceList">
      {values.map((key, i) => {
        const entry = entries.rows.find(e => e.id === key);
        const item = entry ? title(entry) : key;
        return (
          <div className="referenceRow" key={i}>
            <span title={key}>{item}</span>
            {!disabled && (
              <>
                <button
                  type="button"
                  disabled={!i}
                  onClick={() => move(i, i - 1)}
                  aria-label={'Move ' + item + ' up'}
                >
                  <ArrowUp />
                </button>
                <button
                  type="button"
                  disabled={i === values.length - 1}
                  onClick={() => move(i, i + 1)}
                  aria-label={'Move ' + item + ' down'}
                >
                  <ArrowDown />
                </button>
                <button
                  type="button"
                  disabled={values.length <= (schema.minItems ?? 0)}
                  onClick={() => change(values.filter((_, index) => index !== i))}
                  aria-label={'Remove ' + item}
                >
                  <Trash2 />
                </button>
              </>
            )}
          </div>
        );
      })}
      {!disabled && (
        <>
          <button
            id={id}
            type="button"
            disabled={full}
            aria-label={open && !full ? 'Done' : 'Add ' + name}
            aria-expanded={open && !full}
            onClick={() => setOpen(!open)}
          >
            {open && !full ? <X /> : <Plus />}
            {open && !full ? 'Done' : 'Add ' + name}
          </button>
          {open && !full && (
            <div
              className="referencePicker"
              onKeyDown={e => {
                if (e.key === 'Escape') {
                  e.stopPropagation();
                  e.preventDefault();
                  setOpen(false);
                  document.getElementById(id)?.focus();
                }
              }}
            >
              <input
                autoFocus
                type="search"
                aria-label="Find entry"
                placeholder={'Find ' + name.toLowerCase()}
                value={search}
                onChange={e => setSearch(e.target.value)}
              />
              {available.map(e => (
                <button
                  key={e.id}
                  type="button"
                  onClick={() => {
                    change([...values, e.id]);
                    setSearch('');
                    if (values.length + 1 === (schema.maxItems ?? Infinity)) setOpen(false);
                  }}
                  aria-label={title(e)}
                >
                  {title(e)}
                  <small>{e.id}</small>
                </button>
              ))}
              {!entries.busy && !available.length && !entries.tail && (
                <small>No matching entries</small>
              )}
              {entries.tail}
            </div>
          )}
        </>
      )}
    </div>
  );
}
