import type { ContentClient, ContentQuery, Entry } from './sdk.js';
/** Standard TanStack Query options, shared by React, Vue, Solid and QueryClient. */
export function cmsQueryOptions<T extends Record<string, unknown> = Record<string, unknown>>(
  content: ContentClient, query: ContentQuery, options: { scope?: string; staleTime?: number } = {},
) {
  if ((content.isPreview || content.isAuthenticated) && !options.scope) throw new Error('Preview and authenticated queries require a unique non-secret session scope; never dehydrate them into public pages');
  // Snapshot caller input so later mutation cannot change the request under an old key.
  const body = structuredClone(query);
  return {
    queryKey: ['supacms', content.cacheScope, content.isPreview ? 'preview' : content.isAuthenticated ? 'authenticated' : 'published', options.scope ?? 'published', 'query', body] as const,
    queryFn: ({ signal }: { signal: AbortSignal }): Promise<Omit<Awaited<ReturnType<ContentClient['query']>>, 'items'> & {items: Entry<T>[]}> => content.query<T>(body, {signal}),
    staleTime: content.isPreview ? 0 : options.staleTime ?? 30_000,
  };
}
export function cmsEntryOptions<T extends Record<string, unknown> = Record<string, unknown>>(
  content: ContentClient, id: string, options: { scope?: string; staleTime?: number } = {},
) {
  if ((content.isPreview || content.isAuthenticated) && !options.scope) throw new Error('Preview and authenticated queries require a unique non-secret session scope');
  return {
    queryKey: ['supacms', content.cacheScope, content.isPreview ? 'preview' : content.isAuthenticated ? 'authenticated' : 'published', options.scope ?? 'published', 'entry', id] as const,
    queryFn: ({signal}: {signal: AbortSignal}) => content.get<T>(id, {signal}),
    staleTime: content.isPreview ? 0 : options.staleTime ?? 30_000,
  };
}
