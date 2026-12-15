# Fieldnotes, an Astro journal edited with supaCMS

Fieldnotes shows how supaCMS serves as the editorial layer for Supabase. The public journal renders published stories through Astro live collections. The editor’s desk uses the same CMS to create a draft, preview it and publish an approved release without rebuilding the site.

## Try the editor’s desk

Run these commands from the repository root using Node 24. The setup command installs the locked dependencies for the CMS, client and example.

```sh
npm run fieldnotes:setup
npm run fieldnotes
```

1. Open [Editor’s desk](http://127.0.0.1:4321/desk). Compare the current cover with the editable headline and introduction.
2. Change the headline and **Save draft**. Choose **Preview draft** to read the proof in a new tab. A separate private browser window still shows the published headline.
3. Return to the desk and **Send for review**. This creates a release pinned to the saved revision. **Preview release** shows the frozen proof.
4. **Approve revision** as the reviewer. Choose **Publish cover** as the editor, then **View published journal**. The public cover now matches the approved headline.
5. Visit the [workshop](http://127.0.0.1:4321/workshop) for full story editing, revision history, live previews, scheduling and API request details.

The disposable launcher runs embedded Postgres via PGlite, the CMS API and the production Astro server on loopback. It uses separate scoped editor and reviewer identities, with both roles available to the person running this exercise. Credentials stay server-side. Keep this trusted sample local. A production editorial app must authenticate each user and authorize actions independently.

Stop with Ctrl+C to discard the session. Use `FIELDNOTES_PORT=4322 npm run fieldnotes` if port 4321 is occupied. The Supabase Auth and Storage exercises require the persistent stack below.

## Run with persistent local Supabase

From the Supa CMS repository, with its existing local Supabase services and `.dogfood.env` / `.dogfood-admin` configuration available:

```sh
npm install
npm ci --prefix packages/client
npm run sdk:build
npm --prefix examples/fieldnotes install
# Start the API first if it is not already running:
node --import tsx scripts/dogfood-server.ts
# In another terminal, provision only missing Fieldnotes fixtures:
npm run demo:seed
npm run demos
```

Once initialized, `npm run demos` checks and starts the API, original website, original preview lab, and this Astro app. Existing healthy services are preserved. Logs for newly launched services are in `.local-logs/`. Local Supabase itself must already be running. The launcher reports an unhealthy occupied port instead of killing an unknown process.

- Workshop: http://127.0.0.1:4321/workshop
- Journal: http://127.0.0.1:4321
- Handbook: http://127.0.0.1:4321/handbook
- Feature ledger: http://127.0.0.1:4321/coverage
- Original website: http://localhost:3000
- Original ephemeral preview lab: http://127.0.0.1:4311
- CMS API: http://127.0.0.1:4310

Use `127.0.0.1:4321` consistently: it is the registered preview target and the allowed write origin. This is a trusted, single-user local workshop, not a deployable public administrative UI. The CMS still enforces credential policy; there is no visitor login around this local workshop. Keep it on loopback.

## Try the preview system

1. Open the workshop and choose a story, or create a new fieldnote.
2. Open **Live preview**. The real Astro page opens in a second tab with the Supa Preview dock.
3. Return to the workshop, edit the title or paragraphs, and **Save draft**. A visible, unpaused live tab polls every two seconds and reloads when a watched revision changes.
4. Open **Frozen preview**, then save another draft. The frozen view keeps its original content.
5. In the dock, use **Pause**, **Refresh**, **Details**, or **Inspect**. Inspect identifies the entry and field on the rendered page; it does not write content. In a live preview, you can edit the headline and introduction directly.
6. Use **Exit** to clear the HttpOnly preview cookie and return to public content. Live and frozen views share that cookie within one browser profile; opening the second view switches the profile's perspective. Use separate browser profiles to compare both simultaneously.
7. In **Releases**, select story revisions, stage a release, inspect readiness, approve as the separate reviewer, then explicitly publish. Public content changes only on publication. Scheduled jobs use the actual API worker.

Preview tokens stay server-side in HttpOnly cookies. The browser calls same-origin context/version endpoints, never handles a CMS bearer, and stops on session expiry/revocation. A refresh marker prevents an expired browser cookie from silently becoming a public page during auto-refresh. Only the root draft and explicitly watched references participate in a live view; this is not a blanket draft query mode.

## Exercise the CMS

Workshop panels cover editing/history/restore/keyed patches, live and release snapshots, atomic publication and approval, schedules and expiration, queries and relationship expansion, schemas and TypeScript generation, translation groups, real file upload/finalization/usage/families/duplicate detection, identity and forbidden operations, Supabase Auth, MCP, worker/event/audit readouts, archives, reviewable migrations, and staged export/import.

The `/coverage` ledger distinguishes working exercises from API-only or operator workflows. Outbound webhooks need an allowed HTTPS receiver and encryption configuration; cleanup waits its safety window; ownership/field-level UI and inline writes are future work. No AI features are added.

Fixtures use `fn-*` resources and four dedicated models. Seeding never replaces existing drafts or republishes existing entries. Demo credentials are saved to the ignored `.credentials.json` with private file permissions. Admin access is reserved for fixed local schema and operator recipes; it is never sent to the browser. Vite denies serving credential/environment files.

The paragraph editor preserves unchanged rich-text blocks, but editing a paragraph resets its inline marks. It is deliberately a basic editor, not a full Portable Text editor. File uploads support text, PNG, JPEG, WebP and PDF up to 5 MB.

## Integrate the dock into another site

`src/preview-dock.ts` in the core repository is a dependency-free browser module. Import and mount it only in preview pages:

```ts
import {mountPreviewDock} from 'your-path-to/supacms/src/preview-dock';
const dispose = mountPreviewDock({
  endpoint: '/api/preview',
  context, // server-read preview context; never a bearer token
  entries: [entry.id, author.id],
  // Optional: refresh: () => yourRouter.refresh()
});
```

Use the framework-neutral `createPreviewSession` server adapter for GET `enter`/`context`, POST `version`/`exit`, and perspective-aware page reads. The Astro endpoints and `src/lib/cms.ts` are the working reference. Mark source fields with `data-cms-entry` and `data-cms-field`; Listen for the bubbling `supacms:inspect` custom event to build a future editing panel. Dispose the dock on component unmount in SPA integrations. Use the packaged `@supacms/client/preview` export described below. The SDK archive is installable locally; npm registry publication is still pending.

## Verification

```sh
npm run check
npm --prefix examples/fieldnotes run check
npm --prefix examples/fieldnotes run build
npm run demo:check
```

The final command runs against the live local stack and creates dedicated test records. It verifies HTTP pages, fail-closed preview entry/exit, changing live versus frozen content, Auth, MCP, permissions, actual Storage upload, release publication/unpublication, schedules, archives, migrations and import review. On success its test story is left unpublished. The check prints no credentials. Browser interaction/visual QA is separate from these checks.

## Preview different revisions

Open `/workshop?entry=fn-versions&tab=preview` for the three-revision sample. Revision 1 is the first sketch, revision 2 is the public edition, and revision 3 is a newer draft. Choose a revision and click **Preview selected version**. The preview dock now includes its own version picker plus **Live · latest draft**.

Each historical preview stages an exact-revision release and creates a frozen preview from it. It never restores, overwrites, or publishes the chosen revision. Related records use the published baseline captured when that preview is created; this is a historical root preview, not a historical snapshot of the entire site. The picker lists the latest 100 saved revisions. Preview perspectives still share a cookie within a browser profile.

The reusable dock accepts optional `loadVersions`, `selectVersion`, and `selectedVersion` callbacks; the core dock does not know about workshop credentials or management endpoints. Apps should only expose a version catalog to viewers authorized to read those drafts. This local workshop's integration uses its existing server-side editor identity.

## Packaged SDK

Imports now come from `@supacms/client` and its `/server` and `/preview` exports, with a local file dependency on `packages/client`. Rebuild with `npm run sdk:build` after editing SDK source. `src/live.config.ts` connects stories, authors, and the handbook through typed `supaLiveLoader` collections. Every page passes its current request so public, live draft, and frozen snapshot views use the same renderer. Story and handbook bodies use Astro’s `render()` with escaped HTML from the framework-neutral delivery package. Revision metadata and field markers preserve preview inspection. `src/content.config.ts` retains the public-only `/sdk` build-time snapshot example. See `packages/client/README.md` for the complete integration guide.


## Isolated collection and preview verification

Run `npm run test:astro` from the repository root. It builds the SDK, starts an ephemeral CMS database, runs `astro check` and a production build, and verifies the real sample over HTTP and in Chromium. It covers the mobile editor’s desk through publication, request isolation, automatic live refresh, frozen revisions, publication without rebuilding, source inspection, schema errors, missing entries, preview revocation, and exit. It does not access saved demo content or credentials. It uses Playwright Chromium when available, otherwise installed Google Chrome. You can also set `PLAYWRIGHT_CHROMIUM_EXECUTABLE` to a compatible browser.

The sample accepts server-only `FIELDNOTES_CMS_URL` and `FIELDNOTES_ORIGIN` environment variables; defaults remain the local CMS on port 4310 and the site on port 4321. The isolated check supplies temporary loopback addresses. In ordinary demo mode, start your local Supabase services before starting the API.

Public collection dependency tags are returned as `Cache-Tag`; HTML stays `no-store`, including preview and error responses. No route cache is enabled. The SDK documents how other frameworks can use the same delivery layer and cache policy.

## Studio and site blocks in 1.1

On a fresh seed, visit `/journal/the-quiet-craft` to open the FAQ and follow an entry link. The story template renders the components field with the published SDK. The handbook includes shared navigation and proposal review. Seeding preserves existing stories and schemas. Add a components container in a new schema version to enable these blocks on older stories.

Set `PUBLIC_STUDIO_URL` to your editor URL for the preview dock. The form endpoint is disabled unless the server has a restricted `FIELDNOTES_FORM_TOKEN` and the submission model is configured. Never expose this value in a public environment variable. See the [Studio walkthrough](../../docs/STUDIO.md) for a self-contained alternative with example products, shared navigation, an image carousel and a working form.
