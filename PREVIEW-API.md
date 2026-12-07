# Simple headless previews

Public and preview content now share a data-loader interface. Keep this client and the cookie adapter on the application server; the browser receives rendered content, not a management credential.

## Upgrade

Run `npm run migrate` using the migration owner before starting the updated API. Migration 008 adds a transactional delivery-version counter. If using `supacms_runtime`, rerun `ops/runtime-role.sql` as the owner to grant access to the new table. Restart API and workers afterward. This source update does not automatically migrate or redeploy a running installation.

`API_RATE_LIMIT_PER_MINUTE` now applies independently to three shared PostgreSQL buckets: delivery, preview reads, and management. Its default is 600 per minute **per bucket**. Public traffic cannot consume management capacity. Preview launch/exchange still use the management bucket; the buckets are capacity isolation, not separate authorization or a replacement for perimeter per-client limiting.

## One loader, two perspectives

```ts
import { SupaCMS } from './src/sdk.js';

const cms = new SupaCMS(process.env.CMS_URL!);
const publicContent = cms.content();
const previewContent = cms.preview(previewToken);

async function loadPage(content: typeof publicContent, path: string) {
  const resolved = await content.resolve(path);
  const entry = await content.get(resolved.entry.entry_id);
  return { entry, redirect: resolved.redirect, path: resolved.path };
}

await loadPage(publicContent, '/stories/example');
await loadPage(previewContent, '/stories/draft-only');
```

Both clients expose `get(id)`, `query(body)`, `resolve(path)`, and `asset(id, transform?)`. Public reads explicitly omit any management token on the parent client. Preview reads always use their preview credential. An invalid, expired, or revoked preview fails; it never quietly switches to public delivery.

`previewContent.context()` reports session ID, live/snapshot mode, root entry, release, expiration, and the root's visible route and locale. If no permitted route exists, `path` is null. Query and resolve responses carry preview metadata; returned entries and included references carry entry/revision/field-base provenance. These describe content, not positions in a DOM.

## Discover and launch

A credential with `preview:create` can call `GET /v1/preview-targets` to discover registered applications. Administrators continue to register trusted callback URLs through `POST /v1/preview-targets`.

Create a preview through the existing `POST /v1/preview-sessions` API with `target`, `entry`, and `mode`. Supply a `release` for a frozen release preview. Open its returned `launch_url` within 60 seconds. The launch code is one-use; request a new session if the launch is consumed or expires. Session lifetime remains 60–3600 seconds.

## Framework-neutral entry and exit handlers

```ts
import { createPreviewSession } from './src/preview-session.js';

const preview = createPreviewSession(cms, {
  origin: 'https://your-app.example',
});

// Mount these on your framework's Request/Response handlers:
// GET /preview/enter -> preview.enter(request)
// POST /preview/exit -> preview.exit(request)
// Register https://your-app.example/preview/enter as the CMS target.

// In your page's server loader:
const content = preview.content(request);
const page = await loadPage(content, new URL(request.url).pathname);
```

Enter exchanges the code server-side, sets a host-only HttpOnly/SameSite=Lax/Secure cookie, and redirects to the root's preview route (or `/` when there is none). The redirect removes the launch code. Localhost HTTP is supported during development. The origin is explicit, rather than inferred from an untrusted request header.

Exit requires a same-origin POST, clears this browser's cookie, and redirects to `/`. It does not revoke other viewers. Administrative revocation remains `POST /v1/preview-sessions/{id}/revoke`, restricted to the creator or admin. Missing cookies select public content; malformed or stale cookies fail closed. Handle `CMSApiError` in your framework with a friendly expiry/error page and an exit action. Redact launch codes from access logs and keep preview-rendered HTML and your application's preview data endpoints `no-store`; this adapter controls its own redirect response, not every response your framework renders.

## Live refresh

```ts
const controller = new AbortController();
await previewContent.subscribe(async () => {
  // Refetch or notify your app's connected browser to refresh.
}, {
  signal: controller.signal,
  intervalMs: 2000,
  entries: ['page-id', 'author-id'],
  onError: error => console.warn('Preview temporarily unavailable'),
});
```

Run this server-side where the preview credential is held. The future frontend tool can receive a refresh signal through its own application connection.

The subscription calls back initially, then when visible values change. Omitting `entries` watches the root. Specify up to 100 entry IDs for related content; live mode still exposes only the root draft plus published dependencies. Unrelated drafts never become visible. Watched hidden fields and inaccessible entries do not change the fingerprint. Snapshot fingerprints stay stable while their sessions remain valid. There is no global project scan on this polling path.

Polling retries transport errors, 429s and server failures with capped backoff. Expiry/revocation and other permanent client errors reject the subscription. Abort cancels polling. This is bounded entry invalidation, not automatic tracking of arbitrary query membership: if a page lists a collection, refetch that collection through application-level invalidation when membership may change. No WebSocket service is implied.

Public `content().subscribe(...)` watches the transactional publication counter. The existing `cms.subscribe(...)` remains available with its earlier error behavior. Draft writes do not bump the public counter; rolled-back publications do not bump it either.

## Release readiness

`GET /v1/releases/{id}/review` requires `content:read` and the release's normal model/ownership access. It returns `ready`, `blockers`, and `checked_at`. Checks cover active approval, expired publication windows, changed publication pointers, and publication reference/route validity. The dependency check reports its first failure, alongside independent approval/pointer/window blockers; it is not an exhaustive content audit.

The report makes no content or redirect changes. It describes current content readiness, not whether the reader has permission to publish. Publication repeats its checks under transaction locks. A scheduled job also rechecks its authority when it executes. Already published releases report `already_published` rather than inviting republishing.

## MCP and next phase

The compact editorial MCP profile now includes target discovery, preview context, scoped query/resolve/asset reads, watched versions, session revocation, and release review. All calls retain API authorization. No intelligence or automatic conflict repair was added.

The improved example application and frontend preview interface can consume these contracts. Existing single-root live previews and release snapshots remain the supported modes; multi-entry live selections, launch recovery, overlays, and new frontend UI are deferred until the example application demonstrates the need.
