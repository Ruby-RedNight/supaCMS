export { siteBlocks, headerMenuSchema, siteBlockRegistry, siteHref, readSiteForm, formAnswers, submitSiteForm, submissionModel, FormInputError } from './site-blocks.js';
export { planReview, type Edit as ReviewEdit } from './visual-review.js';
export { defineBlock, createBlockRegistry, registeredBlockFields, type RegisteredBlock, type RegisteredContainerOptions } from './registry.js';
export { blockContainer, blockKinds, type BlockContainerOptions, type BlockKind } from './containers.js';
import type { paths } from './generated-api.js';
export type { paths, components, operations } from './generated-api.js';
type Method = 'get'|'post'|'put'|'patch'|'delete';
type MethodFor<P extends keyof paths> = { [M in Method]: paths[P][M] extends undefined ? never : M }[Method];
// Tuple-wrapped (non-distributive) helpers: unwrapping them makes request() fail with TS2590 once DELETE routes exist.
type Payload<O> = [O] extends [{ requestBody: { content: { 'application/json': infer B } } }] ? { body:B } : { body?:never };
type Parameters<O> = [O] extends [{ parameters: { path: infer P } }] ? { path:P } : { path?:never };
type Query<O> = [O] extends [{ parameters: { query?: infer Q } }] ? { query?:Q } : { query?:never };
type Idempotency<O> = [O] extends [{ parameters: { header: { 'Idempotency-Key':string } } }] ? { idempotencyKey:string } : { idempotencyKey?:string };
type Options<O> = Payload<O> & Parameters<O> & Query<O> & Idempotency<O> & { token?:string|null; signal?:AbortSignal };
type Result<O> = O extends { responses: { 200: { content: { 'application/json':infer R } } } } ? R : unknown;
export class CMSApiError extends Error {
  constructor(public status:number, public code:string, message:string, public details?:unknown) { super(message); this.name='CMSApiError'; }
}
export type ReadOptions = { signal?: AbortSignal };
export function createClient(options: { url: string; token?: string; fetch?: typeof fetch }) { return new SupaCMS(options.url, options.token, options.fetch); }
export type Entry<T extends Record<string, unknown> = Record<string, unknown>> = Omit<components['schemas']['Entry'], 'data'> & { data: T };
import type { components } from './generated-api.js';
export type RawOptions = { path?:Record<string,string>; query?:Record<string,unknown>; body?:unknown; idempotencyKey?:string; token?:string|null; signal?:AbortSignal };
/** Server-side management client. Use no token for public delivery, and a preview
 * token override for preview routes. Reuse idempotency keys when retrying writes. */
export class SupaCMS {
  readonly baseUrl:URL;
  constructor(baseUrl:string, private token?:string, private transport:typeof fetch=globalThis.fetch.bind(globalThis)) {
    this.baseUrl=new URL(baseUrl);
    if(!['http:','https:'].includes(this.baseUrl.protocol)||this.baseUrl.username||this.baseUrl.password||this.baseUrl.search||this.baseUrl.hash)throw new Error('Use an HTTP(S) CMS base URL without credentials, query or fragment');
  }
  request<P extends keyof paths,M extends MethodFor<P>>(method:M,path:P,options:Options<paths[P][M]>):Promise<Result<paths[P][M]>> {
    return this.raw(method,path,options as RawOptions) as Promise<Result<paths[P][M]>>;
  }
  /** Published delivery. Anonymous by default: it never inherits this client's management
   * credential. Pass a Supabase user JWT explicitly to read authenticated-delivery models. */
  content(options: { token?: string } = {}): ContentClient {
    if (options.token !== undefined && !options.token.trim()) throw new Error('Delivery token must be non-empty');
    return new ContentClient(this, undefined, options.token);
  }
  /** Bind a read-only preview perspective once, on your application server. */
  preview(token: string): ContentClient {
    if (!token.trim()) throw new Error('Preview token is required');
    return new ContentClient(this, token);
  }
  /** Durable-state polling: invokes onChange initially and when published pointers change.
   * Re-fetch dependent queries; this is invalidation, not an every-mutation event log. */
  async subscribe(onChange:(version:string)=>void|Promise<void>,options:{signal:AbortSignal;intervalMs?:number}):Promise<void>{
    const interval=options.intervalMs??2000;if(interval<250||!Number.isFinite(interval))throw new Error('Polling interval must be at least 250ms');
    let previous:string|undefined;
    while(!options.signal.aborted){
      try{const result=await this.raw('get','/v1/content-version',{token:null,signal:options.signal});if(result.version!==previous){await onChange(result.version);previous=result.version;}}
      catch(error){if(options.signal.aborted)return;throw error;}
      await new Promise<void>(resolve=>{const finish=()=>{clearTimeout(timer);options.signal.removeEventListener('abort',finish);resolve();};const timer=setTimeout(finish,interval);options.signal.addEventListener('abort',finish,{once:true});if(options.signal.aborted)finish();});
    }
  }
  async raw(method:string,template:string,options:RawOptions={}):Promise<any> {
    // Fixed origin prevents tool input from redirecting a management credential.
    if(!template.startsWith('/v1/')||template.includes('..')||template.includes('?')||template.includes('#')||template.includes('\\'))throw new Error('Expected a /v1/ API path');
    const path=template.replace(/\{([^}]+)\}/g,(_m,key)=>{
      const value=options.path?.[key]; if(!value||value==='.'||value==='..'||/[\\/]/.test(value))throw new Error(`Invalid or missing path parameter ${key}`);
      return encodeURIComponent(value);
    });
    const url=new URL(this.baseUrl.href);url.pathname=this.baseUrl.pathname.replace(/\/$/,'')+path;
    for(const [key,value] of Object.entries(options.query??{}))if(value!==undefined&&value!==null)url.searchParams.set(key,String(value));
    const token=options.token===undefined?this.token:options.token;
    const response=await this.transport(url,{method:method.toUpperCase(),redirect:'error',cache:'no-store',signal:options.signal??AbortSignal.timeout(30000),headers:{
      ...(token?{Authorization:`Bearer ${token}`} : {}),...(options.body===undefined?{}:{'Content-Type':'application/json'}),...(options.idempotencyKey?{'Idempotency-Key':options.idempotencyKey}:{})
    },...(options.body===undefined?{}:{body:JSON.stringify(options.body)})});
    let body:any;
    try{body=await response.json();}catch{throw new CMSApiError(response.status,'invalid_response','CMS returned a non-JSON response');}
    if(!response.ok)throw new CMSApiError(response.status,body?.error?.code??'request_failed',body?.error?.message??'CMS request failed',body?.error?.details);
    return body;
  }
}

export type ContentQuery = NonNullable<paths['/v1/content/query']['post']>['requestBody']['content']['application/json'];
export type WatchOptions = { signal: AbortSignal; intervalMs?: number; entries?: string[]; onError?: (error: unknown) => void };

/** The same data loader can consume public or preview content. Failures never fall back to public. */
export class ContentClient {
  constructor(private cms: SupaCMS, private previewToken?: string, private deliveryToken?: string) {}
  get cacheScope(): string { return this.cms.baseUrl.href; }
  get isPreview(): boolean { return this.previewToken !== undefined; }
  /** Published reads made with an explicit caller credential; never share them publicly. */
  get isAuthenticated(): boolean { return this.previewToken === undefined && this.deliveryToken !== undefined; }
  private get prefix() { return this.previewToken ? '/v1/preview' : '/v1/content'; }
  private get token() { return this.previewToken ?? this.deliveryToken ?? null; }
  get<T extends Record<string, unknown> = Record<string, unknown>>(id: string, options: ReadOptions = {}) {
    return this.cms.raw('get', this.previewToken ? '/v1/preview/content/{id}' : '/v1/content/{id}', { path: { id }, token: this.token, signal: options.signal }) as Promise<Entry<T>>;
  }
  query<T extends Record<string, unknown> = Record<string, unknown>>(body: ContentQuery, options: ReadOptions = {}) {
    return this.cms.raw('post', `${this.prefix}/query`, { body, token: this.token, signal: options.signal }) as Promise<Omit<components['schemas']['Query'], 'items'> & {items: Entry<T>[]}>;
  }
  async singleton<T extends Record<string, unknown> = Record<string, unknown>>(model: string, options: ReadOptions = {}): Promise<Entry<T>> {
    if (!this.previewToken) return this.cms.raw('get', '/v1/content/singletons/{model}', { path: { model }, token: this.token, signal: options.signal });
    const page = await this.query<T>({ model, limit: 1 }, options);
    if (!page.items[0]) throw new CMSApiError(404, 'not_found', 'Singleton entry not found');
    return page.items[0];
  }
  resolve(path: string, options: ReadOptions = {}) {
    return this.cms.raw('post', `${this.prefix}/resolve`, { body: { path }, token: this.token, signal: options.signal }) as Promise<import('./generated-api.js').components['schemas']['Resolved']>;
  }
  asset(id: string, transform?: { width?: number; height?: number; resize?: 'cover' | 'contain' | 'fill' }, options: ReadOptions = {}) {
    return this.cms.raw('get', `${this.prefix}/assets/{id}/url`, { path: { id }, query: transform, token: this.token, signal: options.signal }) as Promise<import('./generated-api.js').components['schemas']['AssetURL']>;
  }
  context() {
    if (!this.previewToken) throw new Error('Context inspection requires a preview');
    return this.cms.request('get', '/v1/preview/context', { token: this.previewToken });
  }
  async subscribe(onChange: (version: string) => void | Promise<void>, options: WatchOptions): Promise<void> {
    const interval = options.intervalMs ?? 2000;
    if (!Number.isFinite(interval) || interval < 250) throw new Error('Polling interval must be at least 250ms');
    let previous: string | undefined, failures = 0;
    while (!options.signal.aborted) {
      let version: string | undefined;
      try {
        const result = this.previewToken
          ? await this.cms.raw('post', '/v1/preview/version', { body: options.entries ? { entries: options.entries } : {}, token: this.token, signal: options.signal })
          : await this.cms.raw('get', '/v1/content-version', { token: null, signal: options.signal });
        version = result.version; failures = 0;
      } catch (error) {
        if (options.signal.aborted) return;
        if (error instanceof CMSApiError && error.status < 500 && error.status !== 429) throw error;
        failures++; options.onError?.(error);
      }
      if (version !== undefined && version !== previous) { await onChange(version); previous = version; }
      const delay = failures ? Math.max(1000, Math.min(60000, interval * 2 ** Math.min(failures, 6))) : interval;
      await new Promise<void>(resolve => {
        const finish = () => { clearTimeout(timer); options.signal.removeEventListener('abort', finish); resolve(); };
        const timer = setTimeout(finish, delay);
        options.signal.addEventListener('abort', finish, { once: true });
        if (options.signal.aborted) finish();
      });
    }
  }
}
