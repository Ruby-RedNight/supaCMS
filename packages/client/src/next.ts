import { CMSApiError, type SupaCMS } from './sdk.js';
import { createPreviewSession } from './preview-session.js';
/** App Router adapter. Pass async headers() from next/headers; no Next runtime is bundled. */
export function createNextPreview(cms: SupaCMS, options: {origin: string; cookieName?: string; headers: () => Promise<Pick<Headers, 'get'>>}) {
  const session = createPreviewSession(cms, options);
  const json = (body: unknown, status = 200) => Response.json(body, {status, headers: {'Cache-Control': 'no-store'}});
  async function handler(request: Request) {
    try {
      const url = new URL(request.url), action = url.pathname.split('/').pop();
      if (url.origin !== options.origin) return json({error: 'Invalid origin'}, 403);
      if(request.method === 'GET' && action === 'enter') return await session.enter(request);
      if(request.method === 'GET' && action === 'context') return json(await session.context(request));
      if(request.method === 'POST') {
        if(request.headers.get('origin') !== options.origin) return json({error: 'Invalid origin'}, 403);
        if(action === 'exit') return session.exit(request);
        if(action === 'version') {let body;try {body=await request.json();}catch{return json({error:'Invalid JSON'},400);}return json(await session.version(request, body?.entries));}
      }
      return json({error: 'Unknown preview operation'}, 404);
    } catch(e) {if(e instanceof CMSApiError)return json({error:{code:e.code,message:e.message}},e.status);throw e;}
  }
  return {GET: handler, POST: handler, async content() {
    const headers = await options.headers();
    return session.content(new Request(options.origin, {headers: {cookie: headers.get('cookie') ?? ''}}));
  }};
}
