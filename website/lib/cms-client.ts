export type CMSConnection = { url: string; key?: string };
export async function requestCMS(
  connection: CMSConnection,
  path: string,
  options: {
    method?: string;
    body?: unknown;
    token?: string;
    idempotencyKey?: string;
  } = {},
  transport: typeof fetch = fetch,
) {
  if (!connection.url) throw new Error('CMS connection is not configured');
  if (
    !/^\/(v1\/|openapi\.json$|_dogfood\/)/.test(path) ||
    path.includes('..') ||
    path.includes('%') ||
    path.includes('?') ||
    path.includes('#') ||
    path.includes('\\')
  )
    throw new Error('Invalid CMS API path');
  const url = new URL(connection.url);
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password
  )
    throw new Error('Invalid CMS origin');
  url.pathname = url.pathname.replace(/\/$/, '') + path;
  const response = await transport(url, {
    method: options.method ?? 'GET',
    cache: 'no-store',
    redirect: 'manual',
    signal: AbortSignal.timeout(15000),
    headers: {
      ...(connection.key ? { 'X-Dogfood-Key': connection.key } : {}),
      ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
      ...(options.body === undefined
        ? {}
        : { 'Content-Type': 'application/json' }),
      ...(options.idempotencyKey
        ? { 'Idempotency-Key': options.idempotencyKey }
        : {}),
    },
    ...(options.body === undefined
      ? {}
      : { body: JSON.stringify(options.body) }),
  });
  if (response.status >= 300 && response.status < 400)
    throw new Error('CMS redirects are not permitted');
  return response;
}
