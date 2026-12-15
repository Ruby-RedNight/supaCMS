# @supacms/client

An optional, fetch-based Supa CMS SDK. The HTTP API remains the source of truth and works without this package. The client has no runtime dependencies; framework integrations are separate exports.

Version **1.1.1**, MIT licensed (see [license notice](LICENSE-NOTICE.md)). It is not yet published to npm. From the repository:

```sh
npm run sdk:pack
# In another application, install the resulting archive:
npm install /absolute/path/to/supacms-client-1.1.1.tgz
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

New public and authenticated entries get a readable URL when saved. For example, an entry titled “Above the tree line” in `articles` gets `/articles/above-the-tree-line`. The CMS uses the configured title field, then title, name, headline, slug or the entry ID. Duplicate paths get numeric suffixes. A published path stays stable when the title changes. A string field marked `x-cms-path` overrides the default. Publishing a different path records a redirect from the previous URL. Private models receive no generated route.

Use `entry.url` for links. In your site's catch-all page handler, call `await content.resolve(pathname)`. When `redirect` is true, redirect to the returned `path`. Otherwise render `entry` using its model template. Handle missing routes with HTTP 404. Older pathless revisions stay unchanged until a new revision is saved and published.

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

Mount only in preview pages. The dock supports live polling, frozen snapshots, pause/resume, refresh, expiry, exit, and source inspection using `data-cms-entry` / `data-cms-field`. Optional `loadVersions`, `selectVersion`, and `selectedVersion` connect your authorized version picker. It never invents a version-management endpoint or exposes editor credentials. Listen for `supacms:inspect` to build your editing UI. With a fixed `studioUrl`, live previews can link a selected field to Studio.

### Editing plain text on a live page

Only enable this for an authenticated editor. Mark plain, untransformed text with `fieldAttributes(fieldSource(entry.id, 'title'))`. Pass the revision that rendered the page and a list of editable JSON pointers. The live dock marks eligible leaf elements of the root entry on arrival. Click directly or use Tab and Enter. Field controls follow the selected element, and Preview hides editing cues. It skips snapshots, child entries, links and nested markup.

```ts
mountPreviewDock({
  context,
  inline: {
    revision: entry.revision,
    fields: ['/title', '/summary'],
    async save(change) {
      const response = await fetch('/editor/draft-field', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(change),
      })
      if (!response.ok) throw Error('Could not save. Check the latest draft.')
      return response.json() // { revision: number }
    },
  },
})
```

The application supplies the save handler. Check the editor session, request origin, live preview, entry and allowed field on the server. A preview cookie alone grants no permission to edit. Use the editor's scoped management identity to PATCH the draft with `expected_revision` and a single `set` operation for the requested field and value. Return the new revision. Do not send a management token to the preview page. The Fieldnotes workshop uses its existing loopback-only editor endpoint for the demo.

Define optional `labels` by JSON pointer. For a choice such as a category, set `choices['/category']` to an object with the initial string `value`, an array of string `options` and a `preview(value)` callback that renders the selection locally. Keep the marked element mounted. With a fixed `studioUrl`, list any complex field pointers in `studioFields` to open their full Studio controls.

Provide `saveBatch({entry, expected_revision, changes})` for multi-field editing. Map the array of `{field, value}` changes to a single revision-guarded PATCH and return the new revision. Without this callback, save or cancel each field before changing another. Press Escape to cancel all pending changes or Command/Ctrl-Enter to save. The dock defers automatic refresh while editing and keeps text available on failed saves.

For a custom refresh callback, re-render with fresh context/version metadata and remount the dock if the preview session changes. Preview cookies are shared across tabs in a browser profile. Do not embed preview pages inside public caches.

### Editing rich text on a live page

Keep the marked field container mounted. Register its JSON pointer in `inline.richText` and use a site-owned renderer. This lets the page use its own typography and editor without adding a rich text framework to the client package.

```ts
const richText = {
  '/sections': {
    value: JSON.stringify(entry.data.sections),
    render(value, session) {
      const blocks = JSON.parse(value)
      if (!session) return showFormattedBlocks(blocks)
      showEditor({
        blocks,
        onChange: next => session.change(JSON.stringify(next)),
        onCancel: session.cancel,
      })
    },
  },
} satisfies NonNullable<InlineEditing['richText']>
```

Import the `InlineEditing` type from `@supacms/client/preview`. Supply your own `showFormattedBlocks` and `showEditor` callbacks. The optional `session.event` identifies the initial click for caret placement. The dock calls the renderer without a session when switching fields, saving or canceling. Decode **only** the configured rich text values as JSON when mapping `save` or `saveBatch` to PATCH operations. Validate the field allowlist and authenticated editor on the server. See [the React demo](../studio/src/site-demo.tsx) for a complete implementation.

### Editing a component on the website

Pass a callback in `inline.components` under the marked field pointer, for example `/layout`. The dock passes a `ComponentSession` whose `target` identifies the clicked element. Keep the marked root mounted and render the controls beside the selected component. The dock pauses refresh and hides its bar while the controls are open. Check `session.active()` before a save, and authorize the update on the server. For a root edit, use `session.revision` and call `session.close(saved.revision)` after success. For an independent linked entry, use that entry's own revision and call `session.close()` without advancing the page revision. Also call `session.close()` on cancel. See [the section editor](../studio/src/site-section.tsx) and [the on-page block picker](../studio/src/site-blocks.tsx). Keep a marked container with an add button even when the array is empty. Show the button only while the container has `data-supacms-edit="component"`.

## Working reference and checks

The repository's `examples/fieldnotes` imports this package by name. The journal, author pages, and `/handbook` use request-bound live collections; `/sdk` reads a public build-time collection. Run `npm run test:astro` at the repository root for the isolated production-build and browser preview check. SDK adapter tests exercise TanStack QueryClient, Astro loader behavior and the Next routing bridge; type fixtures compile against real framework types. The core API suite still exercises the same canonical SDK source through compatibility exports.

Framework references: [Astro loaders](https://docs.astro.build/en/reference/content-loader-reference/), [TanStack Query options](https://tanstack.com/query/latest/docs/framework/react/guides/query-options), [Next async headers](https://nextjs.org/docs/app/api-reference/functions/headers).

## Block containers

Use `blockContainer` anywhere a model accepts a JSON Schema property. The result is a keyed array schema. The API checks the type list, block shape, stable keys and counts for writes from any client. A template chooses where to render each field. A region is a placement hint for that template.

```ts
import { blockContainer } from '@supacms/client';

const schema = {
  type: 'object',
  properties: {
    lead: blockContainer({ region: 'lead', allow: ['quote', 'callout'], maxItems: 1 }),
    blocks: blockContainer({ region: 'body' }),
    closing: blockContainer({
      region: 'end',
      allow: ['heading', 'text'],
      maxItems: 4,
      children: { title: 'Notes', allow: ['text', 'quote'], maxItems: 3 },
    }),
  },
};
```

Set `required` on the parent object to require a container. Its `minItems` applies when present. Adding `children` enables the group kind. Use `allow: []` with `children` for a groups-only list. Nest specifications to a finite depth within the model complexity limits. Each row has a unique sibling `_key`, a `kind` and `text`. Quotes accept `attribution`, images require an `image` asset ID and groups require a `children` array. Text is the caption for an image and the heading for a group. Existing untyped text rows are valid only when text is allowed.

### External harness workflow

1. Read `GET /v1/agent/context` or call MCP `get_agent_context`. Each visible model includes `containers` with JSON pointer templates, the type discriminator, allowed types, region when set, and count limits. A null maximum means the schema sets no maximum. Read `GET /v1/models/{id}/contract` for full constraints.
2. Read the current draft and revision. Replace each `@{key}` with the actual parent row key prefixed by `@`, or `{index}` with the position for a non-keyed ancestor. The article example exposes `/closing/@{key}/children`.
3. Use a revision-checked PATCH or a changeset. Insert into an existing array with a fresh key. Set the whole initial array if the field is missing. Preserve keys on edits. Use `move` with `key` and a `before` or `after` key for reordering. Refetch on conflict.

For example, when the group key is `notes` and its child list already exists, the PATCH body can be

```json
{
  "expected_revision": 7,
  "operations": [
    {
      "op": "insert",
      "path": "/closing/@notes/children",
      "value": { "_key": "water", "kind": "text", "text": "Bring water." }
    }
  ]
}
```

Use a distinct Idempotency-Key for each intended write. The SDK and API work independently of the Studio UI and require no embedded agent.

## Registered blocks and visual composition

`defineBlock` pairs a stable kind ID with a name, JSON Schema fields, required keys and an optional local renderer. `createBlockRegistry` produces keyed container schemas. Add these as model properties on creation or when creating a new model version.

```ts
import { createBlockRegistry, defineBlock } from '@supacms/client';

const quote = defineBlock({
  id: 'testimonial',
  name: 'Testimonial',
  fields: {
    quote: { type: 'string', minLength: 1, maxLength: 600 },
    author: { type: 'string' },
  },
  required: ['quote'],
  render: row => row.author ? '“' + row.quote + '” — ' + row.author : row.quote,
});
const cards = createBlockRegistry([quote]);
const columns = defineBlock({
  id: 'columns',
  name: 'Two columns',
  fields: {
    left: cards.container({ title: 'Left', maxItems: 3 }),
    right: cards.container({ title: 'Right', maxItems: 1 }),
  },
  required: ['left', 'right'],
});
const page = createBlockRegistry([quote, columns]);
const schema = {
  type: 'object',
  properties: {
    composition: page.container({ region: 'wide', allow: ['columns', 'testimonial'] }),
  },
};
```

Store each row as `{ _key, kind, ...fields }`. The contract validates one variant per row. Fields from other variants are rejected. The same property may have different constraints on different kinds. `registeredBlockFields(container.items, kind)` resolves the active field schemas and required keys after a JSON round trip. `GET /v1/models/types` generates TypeScript discriminated unions for registry items within the type expansion budget.

Use `page.render(row, context)` with validated rows in a trusted application. The result is the renderer's return value or undefined for an unknown or unrendered kind. Pass framework dependencies in the context. Functions never travel with the model. A change to renderer code requires a frontend build. An updated field contract requires a model version. Studio derives field controls from the contract and shows a field summary when it has no matching local renderer.

### Discover an editable page

```ts
const tree = await cms.request('get', '/v1/entries/{id}/structure', {
  path: { id: 'story-0' },
});
const slot = tree.containers.find(c => c.path === '/composition');
if (!slot?.add_op || !slot.block_types?.includes('testimonial')) {
  throw new Error('Choose another placement.');
}
const definitions = tree.templates[slot.template].definitions;
const row = { _key: crypto.randomUUID(), kind: 'testimonial', quote: 'Worth the climb.' };
const proposal = await cms.request('post', '/v1/changesets', {
  idempotencyKey: crypto.randomUUID(),
  body: {
    operations: [{
      ...tree.proposal,
      operations: [{
        path: slot.path,
        op: slot.add_op,
        value: slot.add_op === 'set' ? [row] : row,
      }],
    }],
  },
});
```

The MCP equivalent is `get_entry_structure`. Concrete paths in `containers` use stable keys, for example `/composition/@trail-pair/right`. Resolve each template by index. Templates describe registered fields, limits and applicable parent kinds, including lists for blocks that have not been created. The structure result distinguishes draft and current model versions. Fetch the actual entry to read values. The proposal skeleton binds the write to that draft revision. A null `add_op` means the current list cannot accept an addition. Review the changeset before accepting it. Approval to publish is separate.

See [the runnable external harness](../../scripts/compose-demo.ts) and [the demo registry](../studio/src/composition.ts) for a product grid, references and nested containers.

## Selective review for custom sites

Fetch the pending changeset and its review with an authenticated management client on your server. For full readers, `GET /v1/changesets/{id}/review` includes an ordered `edits` array with the entry, relative path, change kind and exact values. Keep this order when sending decisions, even if you display them in page order. Paths identify blocks by stable key. Each inserted block, removed block, type swap, unkeyed list and new entry is a single decision. A reorder covers the relative order of existing siblings.

Use the shared planner to render a local projection. For entries absent from `selected`, use the original snapshot. A missing original means the entry has not been created.

```ts
import { planReview } from '@supacms/client';

const { selected } = planReview(proposal.operations, review.edits.map((_, i) => choices[i] !== false));
```

When the reviewer has decided every edit, send one boolean per edit to the existing commit endpoint. Never send the computed draft data as a replacement. The server derives the accepted draft from the immutable proposal, checks permissions, expected revisions, model constraints and references, and stores the decisions in the receipt. Reuse the idempotency key for retries of the same request.

```ts
await cms.request('post', '/v1/changesets/{id}/commit', {
  path: { id: proposal.id },
  idempotencyKey,
  body: { accepted_edits: [true, false, true] }, // Example for exactly three edits
});
```

Omitting `accepted_edits` retains the existing whole-proposal commit. Use `POST /v1/changesets/{id}/reject` to decline everything. Neither action publishes content. Keep management credentials server-side and enforce the editor's session and permissions on the review and decision routes.

## Built-in site blocks

Import the portable definitions from `@supacms/client`. They work without the demo models or React. The registry produces JSON Schema with ordered, keyed lists, variant constraints, and the existing CMS field annotations. Use the standard model contract and entry structure endpoints to discover them in your harness.

```ts
import { siteBlockRegistry, headerMenuSchema } from '@supacms/client';

const properties = {
  navigation: headerMenuSchema,
  content: siteBlockRegistry.container({
    title: 'Page content',
    allow: ['carousel', 'form', 'faq', 'cta'],
    maxItems: 12,
  }),
};
```

Use the header schema on a published singleton for shared navigation. For a menu inside a page, include `navigation` in the container allowlist. Combine `...siteBlocks` with your own definitions in `createBlockRegistry`. Existing model versions keep their original contracts. Apply schema changes explicitly.

| Kind | Rendering contract |
| --- | --- |
| navigation | Render a named `nav` with lists of links and one level of dropdowns. Use `siteHref` to check destinations. It supports relative references, HTTP(S), mailto and tel. |
| carousel | Use each slide's image asset and required alt text. Keep the optional caption inside the figure. Use previous and next buttons, an announced slide count and manual advance. |
| form | Render the published input types, labels, required flags, hints and autocomplete tokens. Use stable field keys for names. |
| faq | Use one native details and summary disclosure per question. |
| cta | Use an anchor for navigation, including the configured link target. |

### Render a container

The SDK includes native HTML renderers for all five kinds, optional browser interactions and scoped styles. No Studio server, React dependency or demo entries are required. Use any model, entry ID and container field. The example below assumes a container named `content`.

```ts
import { createClient } from '@supacms/client';
import { mountSiteBlocks } from '@supacms/client/blocks';
import '@supacms/client/blocks.css';

const content = createClient({ url: 'https://cms.example.org' }).content();
const page = await content.get('home');
const cleanup = await mountSiteBlocks(document.querySelector('main')!, content, page, 'content');
// Call cleanup() before unmounting.
```

For server rendering, call `await renderSiteBlocks(content, page, 'content')` from the same package and insert the returned HTML in your template. Load the stylesheet and call `enhanceSiteBlocks()` in the browser after rendering. Without browser JavaScript, navigation and FAQ disclosures still work, the gallery scrolls horizontally with CSS, and forms use native POST. The browser helper adds slide buttons, Escape handling for menus and inline submission feedback.

For site-wide navigation, load your own singleton with `await content.singleton('settings')` and render its menu field in the shared layout. No model names are reserved for menus. The renderer escapes CMS values and checks link and asset URLs. Use the same content client to read and render each entry. A preview client signs preview assets, marks the source field and disables submission. Authenticated delivery also disables forms because the built-in handler only reads public pages.

The optional fourth argument accepts `currentUrl` (absolute, for active navigation), `formAction` (same-origin path or `false`), `assetUrl` (your CDN resolver), and `renderCustom` (your trusted HTML renderer for other kinds, skipped by default). Escape any content in custom HTML. For static or long-cached pages supply durable image URLs via `assetUrl`. The default delivery asset URLs expire. Style the library through `--supacms-accent`, `--supacms-button-text`, `--supacms-slide-ratio` and `--supacms-gap`, or use your own styles.

### Collecting form responses

Mount this standard Fetch handler at `/supacms/forms` on the site. Replace `pages` and `content` with the public models and fields that may accept responses. The handler checks the origin, limits the body to 1 MiB, reloads the published form and validates the answers against it. The API token stays on the server.

```ts
import { createClient } from '@supacms/client';
import { createSiteFormHandler } from '@supacms/client/server';

const writer = createClient({ url: process.env.CMS_URL!, token: process.env.FORM_WRITER! });
const handle = createSiteFormHandler(writer, {
  origin: 'https://www.example.org',
  fields: { pages: ['content'] },
});
export const POST = (request: Request) => handle(request);
```

Install `submissionModel` once via the models API. Keep its delivery private and limit read access to the people who need responses. Give a dedicated server identity only `content:write` on `form-submissions`. The example helper reads public delivery anonymously and writes private drafts. Set retention and spam controls for your deployment. The handler returns plain text for browser posts and JSON when requested.

### Form fields

Use one stable `_key` per input. The source preview adds `date`, `number`, `select` and `radio` to the existing text, email, tel, checkbox and textarea controls. Update the saved form model schema from the current registry before adding these fields to existing sites. Use the same SDK version for rendering and submission.

```js
const fields = [
  { kind: 'input', _key: 'habitat', label: 'Habitat', type: 'select',
    choices: 'Coast\nForest\nPrairie', required: true },
  { kind: 'input', _key: 'tide', label: 'Tide', type: 'radio',
    choices: 'Rising\nFalling' },
  { kind: 'input', _key: 'day', label: 'Visit date', type: 'date' },
  { kind: 'input', _key: 'temperature', label: 'Temperature (°C)', type: 'number' }
];
```

Enter one choice per line for dropdowns and radio groups. The validator accepts 1–40 distinct, nonempty options of up to 100 characters each. It trims whitespace and checks the selected value against the published choices. Dates require a real calendar day in YYYY-MM-DD format. Numbers must be finite and can include decimals. Answers remain strings in the private submission model.

### Custom form routes

If you use a custom handler with a fixed page and field, a native form can POST with the default HTML encoding. Include hidden fields named `block` (form block key), `revision` (published page revision) and `key` (unique idempotency key). Use `answer.` followed by each input's stable key as its HTML name. Set the value of checkboxes to `yes`. Unchecked optional boxes are omitted. The same request can be retried with the same key.

```ts
import { readSiteForm, submitSiteForm } from '@supacms/client';

// Run inside your site's POST handler after checking the request.
// Resolve pageId from the site's route and constrain the container field here.
const { block, revision, key, answers } = readSiteForm(await request.formData());
const receipt = await submitSiteForm(
  writer, { page: pageId, field: 'content', block, revision }, answers, key,
);
return new Response(receipt.message, { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
```

Handle `FormInputError` as a validation failure. The server reloads the published definition, checks the revision and input values, and derives labels and the confirmation message from that definition. The helper supports forms in a top-level registered container. It stores responses without emailing them. Keep management credentials off the page.

## Page layouts and custom blocks

Import `compositionContainer`, `compositionBlocks`, `layoutSchema` and `sharedSectionsModel` from `@supacms/client/blocks`. The composition preset includes the five site blocks plus two columns, a card grid, feature and testimonial. Pass your catalog model ID to `compositionContainer('catalog')` to include a product grid. Product cards display a title or name and optional detail or description. Register the shared sections model before using linked page sections.

```ts
import { renderSiteBlocks } from '@supacms/client/blocks';
import '@supacms/client/blocks.css';

const content = client.content();
const menu = await content.singleton('footer');
const footer = await renderSiteBlocks(content, menu, 'navigation');
const page = await content.get(pageId);
const agenda = await renderSiteBlocks(content, page, 'agenda', {
  schema: pageSchema.properties.agenda,
  anchorPrefix: 'agenda-',
});
```

Here `pageSchema` is the saved model schema supplied at build time or by trusted server code. Keep management credentials off the public page. Supplying the field schema enables generic rendering of Studio-defined custom blocks. Use `renderCustom` for trusted site-specific HTML and escape all interpolated values. Set a unique anchor prefix for each list that needs fragment links. Use `enhanceSiteBlocks(document)` in the browser after rendering the HTML and call the returned cleanup function on unmount.

### Linking to published content

Menu links, dropdown links and calls to action accept a URL string or a tracked internal link in `href`. Use `destinationSchema` from `@supacms/client/blocks` for a custom block field with the same choices. An external harness can write this shape directly when the model contract allows it.

```json
{
  "_key": "about",
  "kind": "link",
  "label": "Meet the team",
  "href": { "_type": "link", "kind": "internal", "entry": "about-us", "fragment": "team" }
}
```

The API records an outgoing reference. The block renderer reads each linked entry once per list using the supplied content client. It uses the entry’s current canonical URL. If your site maps routes differently, pass an `entryUrl(entry)` function to `renderSiteBlocks`. A missing or inaccessible entry renders as text. Regenerate cached pages when referenced content changes.

Existing URI-only schemas continue to store strings. To enable tracked destinations, update the model with the new block definitions and select the destination again. Existing URLs remain valid.

### Responsive navigation

Import `@supacms/client/blocks.css` for the default menu layout. The renderer uses native details and summary elements for dropdowns. Pass the absolute current URL to mark the first matching destination. Run `enhanceSiteBlocks` for Escape and focus handling. Set `--supacms-menu-background`, `--supacms-menu-color` and `--supacms-menu-highlight` on a wrapping element to match your site. Ridgeline adds a mobile Menu button in its own header.
