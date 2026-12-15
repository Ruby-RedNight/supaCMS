const models = new Set(['journal-site', 'journal-article', 'journal-author']);
/** Public delivery only. No management credential belongs in a site export. */
export async function fetchPublication(base, transport = fetch) {
  const origin = new URL(base);
  if (
    !['http:', 'https:'].includes(origin.protocol) ||
    origin.username ||
    origin.password ||
    origin.search ||
    origin.hash
  )
    throw new Error(
      'CMS_URL must be an HTTP(S) API base URL without credentials',
    );
  const records = [],
    seen = new Set();
  let after = '';
  for (let page = 0; page < 100; page++) {
    const url = new URL(origin.href);
    url.pathname = origin.pathname.replace(/\/$/, '') + '/v1/content';
    url.searchParams.set('limit', '100');
    if (after) url.searchParams.set('after', after);
    const response = await transport(url, {
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok)
      throw new Error(`CMS delivery failed (${response.status})`);
    const body = await response.json();
    if (!Array.isArray(body.items))
      throw new Error('CMS returned an invalid content page');
    records.push(...body.items.filter((record) => models.has(record.model_id)));
    if (body.next_cursor === null)
      return {
        generated_at: new Date().toISOString(),
        source: 'supaCMS published delivery API',
        mode: 'build-time snapshot',
        records,
      };
    if (
      typeof body.next_cursor !== 'string' ||
      !body.next_cursor ||
      seen.has(body.next_cursor)
    )
      throw new Error('CMS returned a repeating or invalid cursor');
    seen.add(body.next_cursor);
    after = body.next_cursor;
  }
  throw new Error('CMS export exceeds 100 pages');
}
