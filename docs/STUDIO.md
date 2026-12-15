# Edit a real page with Studio

For a persistent project, [sign in with Supabase Auth](../packages/studio/README.md#sign-in-with-supabase-auth). The preview below opens a temporary workspace with a built-in editor.

Try an editorial workflow in Ridgeline, a disposable local site included in the supaCMS 1.1.1 source archive. Use Node 22.23.4+ (Node 24 recommended) and npm. Extract the archive, open the supacms directory and run these commands.

```sh
npm run preview
```

Open the address printed by the server. The default is http://127.0.0.1:4312. Each process has a separate in-memory project. Use Navigation → View published site to open the matching site, even when another demo is running. Keep this automatically authenticated server on loopback. It discards its data when stopped.

## Change a story

Open Above the tree line in Articles. Use Open site and click the headline. Formatting and field controls appear beside the selection. Add a block and choose its type. In Composition, try moving a feature between columns. Save a draft and compare it with the published article under Changes. Publish only when you want readers to see it.

For a larger update, select up to 50 entries from one collection. Filter by status before choosing a bulk action. Stage a release to pin revisions together. Changes saved later need to be staged again. Check the calendar for scheduled publication and expiration.

## Build a shared menu

Open Navigation → Main navigation. Add a link, type a label and choose a published page. Search for Ridge flask or filter by Products. The picker shows `/products/ridge-flask`. Entry links follow future path changes. Use URL keeps a fixed address for an external page or a manually maintained path.

Add a dropdown for related links. Reorder entries, save a draft, then publish Site settings. This publishes every change in the singleton. It does not publish the destination pages. Visit `/articles/a-weekend-at-ridge-lake`, open Explore and follow the author or product link. On a phone, open Menu first.

## Define the editing rules

Under Content models, create a collection for repeating records or a singleton for one shared record. Choose registered blocks to allow only selected types in a container and set item limits. Choose custom blocks to define your own fields. Give each list item a stable key so a reorder preserves its identity.

For repeated content, link a shared section instead of duplicating it. Publishing an edit to that section affects every page that resolves it. Check the other uses first. In Media, set alternative text and choose a focal point before cropping.

## Edit together

Open the same saved entry in two browser sessions. Live shows a shared editing room. Check the other editor’s cursor, attach a discussion to a field, then save. Everyone in the room can see unsaved changes. Autosave is optional and never publishes. Save before the last editor leaves. The Node server hosts these rooms in memory. All participants on one entry need to reach the same process.

## Review your harness on the page

Use your own HTTP or MCP client. Discover allowed operations with `GET /v1/agent/context` and inspect editable slots with `GET /v1/entries/{id}/structure`. Read the model contract before proposing keyed changes. With the demo running, try the included harness in a second terminal. Match the port to the one Studio printed.

```sh
STUDIO_PORT=4312 node --import tsx scripts/compose-demo.ts
STUDIO_PORT=4312 node --import tsx scripts/compose-demo.ts --propose
```

The first command prints a proposed request. The second creates and validates a pending changeset. In Reviews, open Preview proposed page. Compare Original and Proposed. Accept, reject or undo individual edits. Save review applies the accepted edits to drafts together. Unsaved decisions belong to the current tab. Publishing is a separate step.

## Connect a site you own

Install the matching client archive. Import the navigation and block helpers from `@supacms/client/blocks` and the stylesheet from `@supacms/client/blocks.css`. Render your published singleton in the shared template. Supply the absolute current URL so the renderer can mark the active link.

```ts
import { renderSiteBlocks } from '@supacms/client/blocks'
import '@supacms/client/blocks.css'

const content = client.content()
const settings = await content.singleton('settings')
const header = await renderSiteBlocks(content, settings, 'navigation', {
  currentUrl: request.url
})
```

Insert the returned HTML in the header. In the browser call `enhanceSiteBlocks(document)` from the same module after rendering and run its cleanup before remounting. Routes on a headless site belong to its frontend. Resolve incoming paths with `content.resolve(path)` and follow canonical redirects. Your own templates can override the menu background, color and highlight with the CSS variables `--supacms-menu-background`, `--supacms-menu-color` and `--supacms-menu-highlight`.

For forms, run the submission handler on the server with explicit origins and allowed fields. Keep credentials out of the browser. See the Astro example under `examples/fieldnotes` for the server route, preview integration and shared renderer.

For an existing project, back up the database, apply pending migrations including 002 and 003 and refresh runtime grants before upgrading. Set `VITE_CMS_URL` for Studio. Provide a site-owned save adapter for inline edits. Live collaboration requires Node with WebSocket upgrades. The Supabase Edge Function handles HTTP editing.
