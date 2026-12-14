import type { Sql } from './db.js';

// Keep segments within routePath's 512 character limit after URL encoding.
function segment(value: string) {
  const slug = value
    .slice(0, 1024)
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/['’]/gu, '')
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-|-$/g, '');
  let result = '';
  for (const char of slug) {
    const encoded = encodeURIComponent(char);
    if (result.length + encoded.length > 200) break;
    result += encoded;
  }
  return result.replace(/-$/, '');
}

export async function defaultPath(
  tx: Sql,
  model: string,
  entry: string,
  data: Record<string, unknown>,
  titleField?: string,
) {
  const names = [titleField, 'title', 'name', 'headline', 'slug'];
  let name = '';
  for (const field of names) {
    if (!field || !Object.hasOwn(data, field)) continue;
    const value = data[field];
    if (typeof value === 'string' && (name = segment(value))) break;
  }
  const prefix = segment(model);
  const base =
    '/' +
    (['assets', 'files', 'v1', 'demo-preview', 'supacms'].includes(prefix) ? 'content/' : '') +
    prefix +
    '/' +
    (name || segment(entry));
  // Reserve historical addresses too, so a new title never steals an old redirect.
  for (let start = 1; ; start += 32) {
    const paths = Array.from({ length: 32 }, (_, i) =>
      start + i === 1 ? base : base + '-' + (start + i),
    );
    const taken = await tx.query<{ path: string }>(
      'SELECT DISTINCT path FROM cms.revision_routes WHERE path=ANY($1::text[]) AND entry_id<>$2',
      [paths, entry],
    );
    const used = new Set(taken.rows.map(r => r.path));
    const free = paths.find(path => !used.has(path));
    if (free) return free;
  }
}
