import {CMSApiError} from '@supacms/client';
/** Collect public dependency tags without enabling shared HTML caching for previews. */
export function liveResult<T>(result: {error?: Error; cacheHint?: {tags?: string[]}} & T, headers: Headers): T {
  if (result.error) {
    if (result.error.name === 'LiveEntryNotFoundError') throw new CMSApiError(404,'not_found','Content is not visible in this view');
    throw result.error;
  }
  const tags = new Set([...(headers.get('Cache-Tag')?.split(',').filter(Boolean) ?? []), ...(result.cacheHint?.tags ?? [])]);
  if (tags.size) headers.set('Cache-Tag',[...tags].join(','));
  return result;
}
