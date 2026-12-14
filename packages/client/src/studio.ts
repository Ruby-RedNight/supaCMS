/** Field paths are JSON Pointers relative to entry.data, as used by PATCH. */
export type FieldSource = { entry: string; field: string };

export function fieldSource(entry: string, key: string): FieldSource {
  return { entry, field: '/' + key.replaceAll('~', '~0').replaceAll('/', '~1') };
}

export function fieldAttributes(source: FieldSource) {
  return { 'data-cms-entry': source.entry, 'data-cms-field': source.field };
}

/** Navigate to the editor without passing preview or management credentials. */
export function studioLink(base: string, { entry, field }: FieldSource) {
  const url = new URL(base);
  if (
    !['https:', 'http:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    throw new Error('Use a fixed Studio URL without credentials, query or fragment');
  url.hash = new URLSearchParams({ entry, field }).toString();
  return url.href;
}
