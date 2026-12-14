export { createSiteFormHandler } from './form-handler.js';
import { SupaCMS, CMSApiError } from './sdk.js';

/** Framework-neutral server adapter. Mount enter on GET and exit on POST. */
export function createPreviewSession(cms: SupaCMS, options: { origin: string; cookieName?: string }) {
  const origin = new URL(options.origin);
  if (origin.origin !== options.origin || !['http:', 'https:'].includes(origin.protocol)) throw new Error('Use an application origin without a path');
  if (origin.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname)) throw new Error('Preview cookies require HTTPS except on localhost');
  const cookieName = options.cookieName ?? 'supacms_preview';
  if (!/^[A-Za-z0-9_-]+$/.test(cookieName)) throw new Error('Invalid cookie name');
  const cookie = (token: string, seconds: number) => `${cookieName}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${seconds}${origin.protocol === 'https:' ? '; Secure' : ''}`;
  const redirect = (path: string, value: string) => new Response(null, { status: 303, headers: { Location: new URL(path, origin).href, 'Set-Cookie': value, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });
  const safePath = (path: string | null) => path && path.startsWith('/') && !path.startsWith('//') && !/[\\\u0000-\u001f\u007f]/.test(path) ? path : '/';
  const readToken = (request: Request) => {
    const values = (request.headers.get('cookie') ?? '').split(';').map(part => part.trim()).filter(part => part.startsWith(cookieName + '='));
    if (!values.length) return undefined;
    if (values.length !== 1) throw new CMSApiError(401, 'invalid_preview_cookie', 'Ambiguous preview cookie');
    try { const token = decodeURIComponent(values[0].slice(cookieName.length + 1)); if (!token) throw Error(); return token; }
    catch { throw new CMSApiError(401, 'invalid_preview_cookie', 'Invalid preview cookie'); }
  };
  return {
    async context(request: Request) {
      const token = readToken(request);
      if (!token) throw new CMSApiError(401, 'preview_required', 'Open a preview session first');
      return cms.preview(token).context();
    },
    async version(request: Request, entries?: string[]) {
      const token = readToken(request);
      if (!token) throw new CMSApiError(401, 'preview_required', 'Open a preview session first');
      return cms.raw('post', '/v1/preview/version', { body: entries ? { entries } : {}, token });
    },
    /** No cookie means public. Invalid/expired cookies fail closed during reads. */
    content(request: Request) { const token = readToken(request); return token === undefined ? cms.content() : cms.preview(token); },
    async enter(request: Request) {
      if (request.method !== 'GET') return new Response(null, { status: 405, headers: { Allow: 'GET' } });
      const url = new URL(request.url);
      if (url.origin !== origin.origin) return new Response(null, { status: 403 });
      const codes = url.searchParams.getAll('code');
      if (codes.length !== 1 || !codes[0]) throw new CMSApiError(400, 'invalid_preview_code', 'One launch code is required');
      const exchange = await cms.request('post', '/v1/preview-exchanges', { body: { code: codes[0] }, token: null });
      const context = await cms.preview(exchange.token).context();
      const seconds = Math.max(0, Math.floor((Date.parse(exchange.expires_at) - Date.now()) / 1000));
      return redirect(safePath(context.path), cookie(exchange.token, seconds));
    },
    /** Exit only clears this browser's cookie; shared preview sessions remain intact. */
    exit(request: Request) {
      if (request.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST' } });
      if (new URL(request.url).origin !== origin.origin || request.headers.get('origin') !== origin.origin) return new Response(null, { status: 403 });
      return redirect('/', cookie('', 0));
    },
  };
}
