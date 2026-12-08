# @supacms/client

An optional, fetch-based Supa CMS SDK. The HTTP API remains the source of truth and works without this package. The client has no runtime dependencies; framework integrations are separate exports.

Version **1.0.0**, MIT licensed (see [license notice](LICENSE-NOTICE.md)). It is not yet published to npm. From the repository:

```sh
npm run sdk:pack
# In another application, install the resulting archive:
npm install /absolute/path/to/supacms-client-1.0.0.tgz
```

Requires Node 22+ on servers, or a modern browser with fetch and AbortController. ESM and TypeScript declarations are included. Astro adapters are verified with Astro 7; TanStack Query with v5; the Next helper follows the current App Router APIs. No CommonJS build is provided.

## Read content

```ts
import {createClient} from '@supacms/client';

const cms = createClient({url: 'https://cms.example.com'});
const content = cms.content();
type Story = {title: string; summary: string; route: string};

const stories = await content.query<Story>({model: 'story', limit: 10});
const story = await content.get<Story>('story-123');
const page = await content.resolve('/journal/hello');
const image = await content.asset('cover-123', {width: 800});
```

Results use the unified v1 `Entry` shape: `id`, `model`, `model_version`, `revision`, `status`, `locale`, `translation_key`, `url`, `created_at`, `updated_at`, `published_at` and `source` alongside `data`. The same shape is returned by delivery, preview and management reads; management and preview reads also include `draft_revision` and `published_revision`. Generics describe your model data; they do not validate it at runtime. The CMS validates writes. You can use your generated CMS model types instead of a handwritten `Story` type. `paths`, `components`, and `operations` export the generated HTTP contract.

`query()` returns a page with `next_cursor`. Fetch the next page using the same query plus `after: page.next_cursor`. The Astro loaders handle all pages automatically. Reads accept an optional `{signal}` argument; `asset` accepts it as its third argument. Errors use `CMSApiError` with `status`, `code`, and `details`.

```ts
const controller = new AbortController();
await content.get('story-123', {signal: controller.signal});
```

HTTP fetches default to `cache: 'no-store'`, a 30-second timeout when no signal is supplied, and blocked redirects. Applications own caching. To customize transport, pass `fetch` to `createClient`; preserve those protections for preview/authenticated calls. Browser delivery requires appropriate API CORS settings or your same-origin proxy.

## Authenticated management (server only)

```ts
const editor = createClient({url: process.env.CMS_URL!, token: process.env.CMS_EDITOR_TOKEN!});
await editor.request('put', '/v1/entries/{id}', {
  path: {id: 'story-123'},
  body: {expected_revision: 4, data: {title: 'A new draft'}},
  idempotencyKey: crypto.randomUUID(),
});
await editor.request('patch', '/v1/entries/{id}', {
  path: {id: 'story-123'},
  body: {expected_revision: 5, operations: [{op: 'set', path: '/title', value: 'A sharper draft'}]},
  idempotencyKey: crypto.randomUUID(),
});
```

`request()` is typed from OpenAPI and accepts `get`, `post`, `put`, `patch` and `delete`; revocations, cancellations and asset abandonment use `delete` on the resource (for example `DELETE /v1/preview-sessions/{id}` or `DELETE /v1/releases/{id}/schedule`). `raw()` is an explicit untyped escape hatch. Reuse the same idempotency key if retrying the same mutation. No automatic write retries occur. Never bundle management or preview bearer tokens into browser code. Calling `editor.content()` deliberately strips its management credential and uses anonymous published delivery. Pass a Supabase Auth user JWT explicitly, `editor.content({ token: userJwt })`, to read `authenticated` delivery models; such a client reports `isAuthenticated`, and `createCollection` then emits `visibility: 'private'` with no shared cache tags. `content.singleton('settings')` reads a singleton model (in preview, the first entry of that model).

## TanStack Query

```ts
import {cmsQueryOptions, cmsEntryOptions} from '@supacms/client/tanstack';

const options = cmsQueryOptions<Story>(cms.content(), {model: 'story', limit: 10});
// React: useQuery(options)
// Vue/Solid: pass options through the framework's normal query hook.
// TanStack Router loader: queryClient.ensureQueryData(options)
const result = await queryClient.fetchQuery(options);
```

Options include stable query keys, the CMS origin, the content perspective, and a query function that forwards TanStack's AbortSignal. Published data defaults to 30 seconds of stale time. The helper depends on no framework runtime. Invalidate with `queryClient.invalidateQueries({queryKey: ['supacms']})`, or pass the full options key for a narrower invalidation.

Preview queries require `{scope: 'unique-non-secret-session-id'}` to separate caches. Never use the bearer token as the scope. Never dehydrate preview/management caches into public HTML. Direct preview clients belong on the server; a browser UI should call an authorized same-origin endpoint. A QueryClient shared across users needs separate scopes or, preferably, request-local instances.

## Next.js App Router

```ts
// lib/cms.ts — server only
import 'server-only';
import {headers} from 'next/headers';
import {createClient} from '@supacms/client';
import {createNextPreview} from '@supacms/client/next';

export const cms = createClient({url: process.env.CMS_URL!});
export const preview = createNextPreview(cms, {
  origin: 'https://www.example.com',
  headers, // async request headers; never a module-level cookie snapshot
});
```

```ts
// app/api/preview/[action]/route.ts
import {preview} from '@/lib/cms';
export const GET = preview.GET;
export const POST = preview.POST;
```

```tsx
// app/journal/[id]/page.tsx
import {preview} from '@/lib/cms';
export default async function Page({params}: {params: Promise<{id: string}>}) {
  const {id} = await params;
  const story = await (await preview.content()).get<{title: string}>(id);
  return <h1 data-cms-entry={story.id} data-cms-field="/title">{story.data.title}</h1>;
}
```

Register `https://www.example.com/api/preview/enter` as a CMS preview target. The helper handles one-use code exchange, HttpOnly cookies, context/version reads, and same-origin POST exit. Invalid or expired preview cookies fail closed. Next's async headers makes this request-specific; do not wrap preview reads in a shared cache. This uses the CMS preview perspective, not Next Draft Mode. Server components, route handlers, and `fetch` are standard Next APIs; the SDK does not bundle Next.js.

## Astro build-time content loader

```ts
// src/content.config.ts
import {defineCollection} from 'astro:content';
import {supaLoader} from '@supacms/client/astro';
export const collections = {
  stories: defineCollection({loader: supaLoader({url: 'https://cms.example.com', model: 'story'})}),
};
```

Read with Astro's `getCollection('stories')` / `getEntry('stories', id)`. Add your collection schema for runtime validation and inferred model types. The loader fetches all published pages, validates them, then replaces the store; removed/unpublished entries disappear on the next successful sync. Build-time data changes when Astro syncs/builds, not on every visitor request. Configure a rebuild when content is published if using a static site.

## Astro live content loader

```ts
// src/live.config.ts
import {defineLiveCollection} from 'astro:content';
import {supaLiveLoader} from '@supacms/client/astro';
export const collections = {
  stories: defineLiveCollection({loader: supaLiveLoader({url: 'https://cms.example.com', model: 'story'})}),
};
```

```astro
---
import {getLiveCollection} from 'astro:content';
const {entries, error} = await getLiveCollection('stories');
if (error) throw error;
---
{entries?.map(entry => <h2>{String(entry.data.title)}</h2>)}
```

Use `getLiveEntry('stories', {id: 'story-123'})` or `{path: '/journal/story'}` for one record. Collection filters accept CMS search, where, order, locale and other query options; the configured model stays fixed. Queries fetch all matching pages, so narrow large collections with filters. Entry lookups enforce the model independently of collection filters.

Live entry `data` contains the model fields plus reserved `_cms` metadata: `entry`, `revision`, `model`, `modelVersion`, `createdAt`, `updatedAt`, `publishedAt`, and, for path lookups, `path` and `redirect`. Handle redirects in your route. A missing entry becomes Astro's `LiveEntryNotFoundError`; map it to HTTP 404. Authentication, validation, and transport failures remain errors, never public fallbacks.

### Framework-neutral delivery

The underlying collection layer has no Astro dependency:

```ts
import {createCollection, renderRichText} from '@supacms/client/delivery';

const stories = createCollection(content, {
  model: 'story',
  parse: data => storySchema.parse(data), // any validator is supported
  render: (data, source) => renderRichText(data.body, {
    source: {entry: source.entry, field: '/body'},
  }),
});
const entry = await stories.get({path: '/journal/story'}, {signal});
const result = await stories.query({search: 'publishing'}, {signal});
```

Bind `content` once per request, using either `cms.content()` or `preview.content(request)`. Both return the same delivery shape: `id`, validated `data`, revision/route `source`, `cache` policy, and optional `rendered.html`. Pagination and abort signals are shared across frameworks. No process-wide preview state or content cache is introduced. The existing HTTP delivery and preview APIs already supply this information; no Astro-specific server endpoints or database schema are needed.

`renderRichText()` escapes text and attributes, allowlists tags and link protocols, supports decorators and nested lists, and can add source markers for inspection. For internal annotations, provide a `resolveLink(entryId)` callback with URLs resolved in the same perspective; unavailable links render as text. Custom `render` callbacks are responsible for producing safe HTML.

### Request-bound Astro previews and rendering

```ts
// src/live.config.ts — server configuration
import {defineLiveCollection} from 'astro:content';
import {supaLiveLoader} from '@supacms/client/astro';
import {renderRichText} from '@supacms/client/delivery';

export const collections = {
  stories: defineLiveCollection({
    loader: supaLiveLoader({
      url: 'https://cms.example.com',
      model: 'story',
      content: request => preview.content(request),
      parse: data => storySchema.parse(data),
      render: (data, source) => renderRichText(data.body, {source:{entry:source.entry}}),
    }),
  }),
};
```

Here `preview` is your server-side `createPreviewSession()` instance, and `storySchema` is your model validator. The parser infers the loader's data type and validates before HTML is rendered. You may also set Astro's collection `schema`; include `_cms` in that schema if pages use the metadata. Fieldnotes demonstrates both layers in `src/lib/schemas.ts` and `src/live.config.ts`.

```astro
---
import {getLiveEntry, render} from 'astro:content';
const result = await getLiveEntry('stories', {path: Astro.url.pathname, request: Astro.request});
if (result.error) {
  if (result.error.name === 'LiveEntryNotFoundError') return new Response('Not found', {status:404});
  throw result.error;
}
const entry = result.entry!;
if (entry.data._cms.redirect && entry.data._cms.path) return Astro.redirect(entry.data._cms.path, 307);
Astro.response.headers.set('Cache-Control', 'no-store');
const {Content} = await render(entry);
---
<h1>{entry.data.title}</h1>
<Content />
```

Pass `request` to `getLiveCollection()` too. When a `content` resolver is configured, omitting the request fails closed. Requests and preview credentials are never sent in CMS query bodies or copied into returned entries. Do not put preview tokens in module-level loader options. Keep the build-time `supaLoader` public-only; it does not accept a perspective resolver.

### Cache behavior

Public delivery results include model and entry dependency tags, even for empty queries. The Astro adapter maps these to `cacheHint.tags`. Preview delivery returns `visibility: 'private'`, no tags, and no Astro cache hints. The neutral policy has `maxAge: 0`: tags describe dependencies, not an automatic caching or invalidation system. Positive route-cache lifetimes require your own publication invalidation wiring and a preview bypass. Fieldnotes exposes public tags in `Cache-Tag` and applies `Cache-Control: no-store` to all HTML, including errors and redirects.

`createdAt` is when the entry was first created. On delivery and preview reads, `updatedAt` is when the served revision was stored and `publishedAt` is the entry's latest publication time (or `null`). Neither is advertised as HTTP `Last-Modified`, since publishing or restoring an older revision can change delivery later. The preview dock continues to poll perspective-specific version endpoints and watches referenced entries independently of collection caching.

## Framework-neutral preview helpers and dock

```ts
import {createPreviewSession} from '@supacms/client/server';
const preview = createPreviewSession(cms, {origin: 'https://www.example.com'});
// GET enter: preview.enter(request)
// POST exit: preview.exit(request)
// GET context: preview.context(request)
// POST version: preview.version(request, watchedEntries)
// page reads: preview.content(request).get('story-123')
```

Use standard Request/Response objects. For your own context/version route handlers, require the expected origin for POST, return `Cache-Control: no-store`, and translate `CMSApiError` statuses. GET enter and POST exit validate method/origin themselves. The Next adapter supplies the full routing bridge. Astro's Fieldnotes example demonstrates the same routes directly.

```ts
import {mountPreviewDock} from '@supacms/client/preview';
const dispose = mountPreviewDock({
  context, // server-read session metadata, never a bearer token
  entries: [story.id],
  endpoint: '/api/preview',
  // refresh: () => router.refresh(), // optional SPA callback
});
// dispose() on component unmount
```

Mount only in preview pages. The dock supports live polling, frozen snapshots, pause/resume, refresh, expiry, exit, and source inspection using `data-cms-entry` / `data-cms-field`. Optional `loadVersions`, `selectVersion`, and `selectedVersion` connect your authorized version picker. It never invents a version-management endpoint or exposes editor credentials. Listen for `supacms:inspect` to build your editing UI. Inline content writes are not part of the dock yet.

For a custom refresh callback, re-render with fresh context/version metadata and remount the dock if the preview session changes. Preview cookies are shared across tabs in a browser profile. Do not embed preview pages inside public caches.

## Working reference and checks

The repository's `examples/fieldnotes` imports this package by name. The journal, author pages, and `/handbook` use request-bound live collections; `/sdk` reads a public build-time collection. Run `npm run test:astro` at the repository root for the isolated production-build and browser preview check. SDK adapter tests exercise TanStack QueryClient, Astro loader behavior and the Next routing bridge; type fixtures compile against real framework types. The core API suite still exercises the same canonical SDK source through compatibility exports.

Framework references: [Astro loaders](https://docs.astro.build/en/reference/content-loader-reference/), [TanStack Query options](https://tanstack.com/query/latest/docs/framework/react/guides/query-options), [Next async headers](https://nextjs.org/docs/app/api-reference/functions/headers).
