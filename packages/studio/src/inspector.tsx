import { siteHref, registeredBlockFields } from '@supacms/client';
import { badLink, isLayout } from './layout';
import { useEffect, useState } from 'react';
import type { SupaCMS } from '@supacms/client';
import { ChevronDown, ChevronRight, ClipboardCheck } from 'lucide-react';
import { type Data, type Item, type Schema, type Model, label, errorText } from './types';
import './inspector.css';

type FieldSchema = Schema & {
  'x-cms-link'?: boolean;
  'x-cms-path'?: boolean;
  properties?: Record<string, Schema>;
  required?: string[];
  minItems?: number;
  maxItems?: number;
};
type Report = { words: number; links: number; issues: Map<string, string> };
const segmenter =
  typeof Intl.Segmenter === 'function'
    ? new Intl.Segmenter(undefined, { granularity: 'word' })
    : null;
function wordCount(value: string) {
  if (!segmenter) return value.match(/[\p{L}\p{N}]+/gu)?.length ?? 0;
  let total = 0;
  for (const part of segmenter.segment(value)) if (part.isWordLike) total++;
  return total;
}
function validURL(value: unknown) {
  if (typeof value !== 'string' || value.length > 2048 || /[\s\u0000-\u001f\u007f]/u.test(value))
    return false;
  try {
    const url = new URL(value);
    return (
      ['http:', 'https:', 'mailto:', 'tel:'].includes(url.protocol) &&
      !url.username &&
      !url.password &&
      !!url.pathname
    );
  } catch {
    return false;
  }
}
function check(model: Model, data: Data, invalid: string[]): Report {
  const report: Report = { words: 0, links: 0, issues: new Map() };
  function visit(key: string, s: FieldSchema, value: unknown, required: boolean, location = '') {
    const issue = (message: string) => {
      if (!report.issues.has(key)) report.issues.set(key, location + message);
    };
    if (value === undefined || value === '') {
      if (required) issue('Required field is empty');
      if (value === undefined) return;
    }
    if (s['x-cms-ui']?.widget === 'destination') {
      visit(
        key,
        typeof value === 'string' ? { format: 'uri-reference' } : { 'x-cms-link': true },
        value,
        required,
        location,
      );
      return;
    }
    if (s.enum && !s.enum.includes(value)) return issue('Choose a listed value');
    if (
      typeof s.type === 'string' &&
      (s.type === 'array'
        ? !Array.isArray(value)
        : s.type === 'integer'
          ? !Number.isInteger(value)
          : s.type === 'object'
            ? value === null || Array.isArray(value) || typeof value !== 'object'
            : typeof value !== s.type)
    )
      return issue('Expected ' + s.type);
    if (s['x-cms-link']) {
      report.links++;
      const link = value as Data;
      if (!link || link._type !== 'link' || !['internal', 'external'].includes(String(link.kind)))
        return issue('Invalid link');
      if (link.kind === 'external' && !validURL(link.href)) issue('Invalid link URL');
      if (
        link.kind === 'internal' &&
        !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/.test(String(link.entry || ''))
      )
        issue('Missing or invalid link target');
      return;
    }
    if (typeof value === 'number') {
      if (s.minimum !== undefined && value < s.minimum) issue('Minimum ' + s.minimum);
      if (s.maximum !== undefined && value > s.maximum) issue('Maximum ' + s.maximum);
    }
    if (typeof value === 'string') {
      if (s.format === 'uri-reference') {
        report.links++;
        if (!siteHref(value)) issue('Use a site path, web address, email or telephone link');
        return;
      }
      const length = Array.from(value).length;
      if (s.minLength !== undefined && length < s.minLength)
        issue('Minimum ' + s.minLength + ' characters');
      if (s.maxLength !== undefined && length > s.maxLength)
        issue('Maximum ' + s.maxLength + ' characters');
      if (s['x-cms-reference'] || s['x-cms-asset']) {
        if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/.test(value)) issue('Invalid reference ID');
      } else if (!s.enum && !s['x-cms-path']) report.words += wordCount(value);
    }
    if (Array.isArray(value)) {
      if (s.minItems !== undefined && value.length < s.minItems)
        issue('Minimum ' + s.minItems + ' items');
      if (s.maxItems !== undefined && value.length > s.maxItems)
        issue('Maximum ' + s.maxItems + ' items');
      value.forEach((block, index) => {
        const at = 'Block ' + (index + 1) + ' · ';
        if (isLayout(s) && block && typeof block === 'object') {
          if (block.href) report.links++;
          if (badLink(block)) issue(at + 'Add a button label and a valid HTTP or HTTPS link');
          for (const prop of ['heading', 'body', 'linkLabel'])
            if (typeof block[prop] === 'string') report.words += wordCount(block[prop]);
        } else if (s['x-cms-richtext']) {
          if (!Array.isArray(block?.children) || !Array.isArray(block?.markDefs))
            return issue('Invalid text block');
          report.words += wordCount(block.children.map((c: Data) => c?.text).join(''));
          for (const link of block.markDefs) visit(key, { 'x-cms-link': true }, link, true, at);
        } else if (s.items) visit(key, s.items, block, true, at);
      });
    } else if (value && typeof value === 'object' && s.properties) {
      const variant = registeredBlockFields(s, String((value as Data).kind));
      const fields = variant?.fields ?? s.properties;
      for (const [name, field] of Object.entries(fields)) {
        if (name.startsWith('_')) continue;
        visit(
          key,
          field,
          (value as Data)[name],
          !!(variant?.required ?? s.required)?.includes(name),
          location + label(name) + ' · ',
        );
      }
    }
  }
  for (const [key, schema] of Object.entries(model.schema.properties || {})) {
    if (invalid.includes(key)) report.issues.set(key, 'Invalid JSON');
    else visit(key, schema, data[key], !!model.schema.required?.includes(key));
  }
  return report;
}

type Reference = { entry: string; path: string };
type Props = {
  client: SupaCMS;
  item: Item;
  model: Model;
  data: Data;
  invalid: string[];
  jump: (key: string) => void;
  openEntry: (id: string) => void;
};
function References({ client, item, openEntry }: Pick<Props, 'client' | 'item' | 'openEntry'>) {
  const [refs, set] = useState<{ incoming: Reference[]; outgoing: Reference[] }>(),
    [error, fail] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    client
      .raw('get', '/v1/entries/{id}/references', {
        path: { id: item.id },
        signal: controller.signal,
      })
      .then(r => {
        if (!controller.signal.aborted) set(r);
      })
      .catch(e => {
        if (!controller.signal.aborted) fail(errorText(e));
      });
    return () => controller.abort();
  }, [client, item.id]);
  if (error) return <small>{error}</small>;
  if (!refs) return <small>Checking saved references…</small>;
  return (
    <>
      {(['outgoing', 'incoming'] as const).map(type => (
        <div key={type}>
          <small>
            {type === 'outgoing' ? 'Saved draft references' : 'Published entries linking here'} ·{' '}
            {refs[type].length}
          </small>
          {refs[type].map((r, i) => (
            <button type="button" key={i} onClick={() => openEntry(r.entry)}>
              {r.entry} <small>{r.path}</small>
              <ChevronRight />
            </button>
          ))}
        </div>
      ))}
    </>
  );
}

export function Inspector({ client, item, model, data, invalid, jump, openEntry }: Props) {
  const [open, toggle] = useState(false);
  const { issues, words, links } = check(model, data, invalid);
  return (
    <details className="quality" onToggle={e => toggle(e.currentTarget.open)}>
      <summary>
        <ClipboardCheck />
        <span>Checks</span>
        <small>
          {words} {words === 1 ? 'word' : 'words'}
          {words > 0 ? ' · ' + Math.ceil(words / 200) + ' min read' : ''}
        </small>
        {!!issues.size && (
          <b>
            {issues.size} {issues.size === 1 ? 'issue' : 'issues'}
          </b>
        )}
        <ChevronDown />
      </summary>
      {open && (
        <div className="qualityBody">
          {issues.size ? (
            [...issues].map(([key, reason]) => (
              <button type="button" key={key} onClick={() => jump(key)}>
                <span>{model.schema.properties?.[key]?.title || label(key)}</span>
                <small>{reason}</small>
                <ChevronRight />
              </button>
            ))
          ) : (
            <p>No local field issues found.</p>
          )}
          <small>
            Estimated at 200 words per minute.{' '}
            {links > 0 && 'Links checked for format only · ' + links}
          </small>
          {item.id && (
            <References
              client={client}
              key={item.id + ':' + item.revision}
              item={item}
              openEntry={openEntry}
            />
          )}
        </div>
      )}
    </details>
  );
}
