import {CMSApiError, type ContentClient, type ContentQuery, type Entry, type ReadOptions} from './sdk.js';
export {renderRichText, type RichTextBlock} from './richtext.js';

export type CollectionQuery = Omit<ContentQuery, 'model' | 'after' | 'limit'>;
export type EntryLookup = {id: string; path?: never} | {path: string; id?: never};
export type DeliveryCache = {visibility: 'public' | 'private'; maxAge: 0; tags: string[]};
export type ContentSource = {
  entry: string; revision: number; model: string; modelVersion: number;
  createdAt: string; updatedAt: string; publishedAt: string | null;
  path?: string; redirect?: boolean;
};
export type DeliveryEntry<T extends Record<string, unknown>> = {
  id: string; data: T; source: ContentSource; cache: DeliveryCache; rendered?: {html: string};
};
export type CollectionOptions<T extends Record<string, unknown>> = {
  model: string;
  query?: CollectionQuery;
  /** Use any validator (Zod, Valibot, JSON Schema, or a plain function). */
  parse?: (data: Record<string, unknown>) => T | Promise<T>;
  /** Must return safe HTML. renderRichText is provided for CMS Portable Text. */
  render?: (data: T, source: ContentSource) => string | Promise<string>;
};

/** Framework-neutral, perspective-bound delivery. Never shares data between requests. */
export function createCollection<T extends Record<string, unknown> = Record<string, unknown>>(
  content: ContentClient, options: CollectionOptions<T>,
) {
  const prefix = `supacms:${encodeURIComponent(content.cacheScope)}`;
  const shared = !content.isPreview && !content.isAuthenticated;
  const cache = (ids: string[] = []): DeliveryCache => ({
    visibility: shared ? 'public' : 'private', maxAge: 0,
    tags: shared ? [`${prefix}:model:${options.model}`, ...ids.map(id => `${prefix}:entry:${id}`)] : [],
  });
  async function prepare(entry: Entry, route?: {path: string; redirect: boolean}): Promise<DeliveryEntry<T>> {
    if (entry.model !== options.model) throw new CMSApiError(502, 'model_mismatch', 'CMS returned an entry from another model');
    const data = options.parse ? await options.parse(entry.data) : entry.data as T;
    const source: ContentSource = {entry: entry.id, revision: entry.revision, model: entry.model,
      modelVersion: entry.model_version, createdAt: entry.created_at, updatedAt: entry.updated_at,
      publishedAt: entry.published_at, ...route};
    return {id: entry.id, data, source, cache: cache([entry.id]),
      ...(options.render ? {rendered: {html: await options.render(data, source)}} : {})};
  }
  return {
    async get(lookup: EntryLookup, read: ReadOptions = {}): Promise<DeliveryEntry<T> | undefined> {
      // Catch only delivery 404s: validation/render failures must never masquerade as missing content.
      let entry: Entry, route: {path: string; redirect: boolean} | undefined;
      try {
        if (lookup.path !== undefined) {
          const resolved = await content.resolve(lookup.path, read);
          entry = resolved.entry; route = {path: resolved.path, redirect: resolved.redirect};
        } else entry = await content.get(lookup.id, read);
      } catch (error) {if (error instanceof CMSApiError && error.status === 404) return undefined; throw error;}
      if (entry.model !== options.model) return undefined;
      return prepare(entry, route);
    },
    async query(filter: CollectionQuery = {}, read: ReadOptions = {}) {
      const entries: DeliveryEntry<T>[] = [], cursors = new Set<string>();
      let after: string | undefined;
      do {
        read.signal?.throwIfAborted();
        const page = await content.query({...options.query, ...filter, model: options.model, limit: 100, after}, read);
        for (const entry of page.items) entries.push(await prepare(entry));
        if (!page.next_cursor) break;
        if (cursors.has(page.next_cursor)) throw new Error('CMS repeated a pagination cursor');
        cursors.add(page.next_cursor); after = page.next_cursor;
      } while (true);
      return {entries, cache: cache(entries.map(entry => entry.id))};
    },
  };
}
