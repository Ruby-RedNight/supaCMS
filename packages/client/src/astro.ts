import type { Loader, LiveLoader } from 'astro/loaders';
import { createClient, type ContentClient, type ContentQuery, type Entry } from './sdk.js';
import {createCollection, type CollectionOptions, type ContentSource, type EntryLookup, type DeliveryEntry} from './delivery.js';
type Filters = Omit<ContentQuery, 'model' | 'after' | 'limit'>;
export type AstroLoaderOptions = { url: string; model: string; query?: Filters; fetch?: typeof fetch };
async function all(options: AstroLoaderOptions, filter?: Filters) {
  const content = createClient(options).content();
  const rows: Entry[] = [], cursors = new Set<string>();
  let after: string | undefined;
  do {
    const page = await content.query({...options.query, ...filter, model: options.model, limit: 100, ...(after ? {after} : {})});
    rows.push(...page.items);
    if (!page.next_cursor) return rows;
    if (cursors.has(page.next_cursor)) throw new Error('CMS repeated a pagination cursor');
    cursors.add(page.next_cursor); after = page.next_cursor;
  } while (true);
}
/** Public build-time collection. Draft credentials are deliberately not accepted. */
export function supaLoader(options: AstroLoaderOptions): Loader {
  return {name: 'supacms', async load({store, parseData, generateDigest}) {
    const entries = await all(options);
    // Complete fetching and validation before replacing a previously valid collection.
    const staged = await Promise.all(entries.map(async entry => ({
      id: entry.entry_id, data: await parseData({id: entry.entry_id, data: entry.data}),
      digest: generateDigest({revision: entry.revision, data: entry.data}),
    })));
    store.clear(); for (const entry of staged) store.set(entry);
  }};
}
export type AstroContentData<T extends Record<string, unknown>> = T & {_cms: ContentSource};
export type LiveEntryFilter = EntryLookup & {request?: Request};
export type LiveCollectionFilter = Filters & {request?: Request};
export type AstroLiveLoaderOptions<T extends Record<string, unknown>> = AstroLoaderOptions & CollectionOptions<T> & {
  /** Resolve a perspective for each request. When configured, callers MUST pass request.
   * Never capture a preview token in this module-level configuration.
   */
  content?: (request: Request) => ContentClient | Promise<ContentClient>;
};
/** Thin Astro adapter over the framework-neutral delivery collection. */
export function supaLiveLoader<T extends Record<string, unknown> = Record<string, unknown>>(
  options: AstroLiveLoaderOptions<T>,
): LiveLoader<AstroContentData<T>, LiveEntryFilter, LiveCollectionFilter> {
  async function collection(request?: Request) {
    if (options.content && !request) throw new Error('This collection requires a request-bound content perspective');
    const content = options.content ? await options.content(request!) : createClient(options).content();
    return createCollection(content, options);
  }
  function entry(record: DeliveryEntry<T>) {
    if (Object.hasOwn(record.data, '_cms')) throw new Error('_cms is reserved for delivery metadata in the Astro adapter');
    return {id: record.id, data: {...record.data, _cms: record.source},
      ...(record.rendered ? {rendered: record.rendered} : {}),
      ...(record.cache.visibility === 'public' ? {cacheHint: {tags: record.cache.tags}} : {})};
  }
  const failure = (error: unknown) => ({error: error instanceof Error ? error : new Error(String(error))});
  return {name: 'supacms-live',
    async loadCollection({filter}) {try {
      const {request, ...query} = filter ?? {};
      const result = await (await collection(request)).query(query, {signal: request?.signal});
      return {entries: result.entries.map(entry),
        ...(result.cache.visibility === 'public' ? {cacheHint: {tags: result.cache.tags}} : {})};
    } catch(error) {return failure(error);}},
    async loadEntry({filter}) {try {
      const {request, ...lookup} = filter;
      const result = await (await collection(request)).get(lookup, {signal: request?.signal});
      return result ? entry(result) : undefined;
    } catch(error) {return failure(error);}},
  };
}
