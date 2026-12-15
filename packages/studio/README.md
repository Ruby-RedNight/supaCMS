# supaCMS Studio

Studio is an optional React editor for the management API. It runs separately from the CMS and uses the same SDK, permissions and revision checks as other clients.

## Run the demo

From the repository root with Node 22.23.4+ (Node 24 recommended), run

```sh
npm run preview
```

Open http://127.0.0.1:4312 and choose an article from Home. Edit a headline in the form, click an illustrated cover to change it, and save a draft. Compare the saved draft with the published version under Changes. History restores a previous revision into a new draft. The demo uses a fresh in-memory PostgreSQL database. Its loopback server supplies a scoped demo identity and discards all data when stopped. Keep the demo on loopback.

Use **Navigation → View published site** to open the same project. Each demo server has independent data. Follow the [complete editing walkthrough](../../docs/STUDIO.md) for examples and upgrade notes.

## Navigate Studio

Home shows recently updated entries, pending reviews and staged releases. Use Command-K or Control-K outside a rich text selection to find a command, collection or entry. Use the arrow keys and Enter to select a result. On small screens, expand the menu for all destinations.

- Select a collection and open View options to filter by field or change the last column. Switch between table and grid. Saved views include filter text and stay in this browser, scoped to the API, identity and collection.
- Open Visual editor to type directly into text fields on the Studio canvas. Changes share the draft form. Save manually or opt into Autosave on an existing draft. The preference lasts for this browser tab. Autosave waits for 1.8 seconds of inactivity on Fields. It never publishes. If a save conflicts, choose Review changes and resolve overlapping fields before saving.
- Open a rich text field such as Sections on the demo article Above the tree line. Select words to apply formatting or use Command-K or Control-K to link to an entry or web address. Place the cursor in a link to edit or remove it. Type `/` at the beginning of a paragraph, filter styles and press Enter. Markdown shortcuts such as `## `, `> `, `- ` and `1. ` also work. Focus mode expands the field. Escape returns to the form.
- Choose **Add block** to insert Text, Heading, Quote, Callout or Image in new Blocks fields. Escape closes the picker without inserting. Existing text blocks need no migration. Earlier Studio text-only presets support the four text-based choices. Images require an asset field on the model.
- For custom keyed arrays, define a string enum on `kind`, `_type` or `type` to populate the picker. Single-type arrays insert directly.
- Use the move buttons or drag structured blocks into order. Duplicate a block to start with the same values, or undo a removal. The editor keeps block keys stable across moves.
- Open Checks for word count, estimated reading time, local validation and saved entry references. Select a flagged field to jump to it. Link checks validate format without visiting the destination. The server still applies its own checks on save and publication.
- History compares saved revisions side by side. Swap the two sides or include unchanged fields for context. Restoring a revision creates a draft and leaves the published version intact.
- Select the comment bubble beside a field to start a thread on the saved revision. The number counts unresolved threads for that field. Replies, assignments and resolutions leave your draft untouched. Discussion lists threads across all fields and revisions. Assignments use management identity IDs and appear on Home.
- Other editors viewing this entry appear above the tabs. Selecting a field shows colleagues which field you are working on. Studio checks presence and comment activity every three seconds while visible. A disconnected session expires after 15 seconds. Presence shares your identity and selected field. In a live editing room, participants also receive unsaved edits. If two people save conflicting changes, review them before retrying.
- Discussions and presence require full entry read access. Posting a comment also requires write or approval permission.
- Languages filters content by language, collection and status. Admins can configure language fallbacks. Use Translations on an unpublished entry to assign its language once. Compare and edit translations side by side. Creating a translation saves a draft and links it in a separate request. Retry a failed link in the same dialog to reuse the created draft.
- Media supports uploads, folder and alt text metadata, image thumbnails and filtering. The demo stores files in memory. Connected projects need private Storage and the appropriate `asset:read` and `asset:write` scopes. Open a file to browse its versions or upload a new one. Previous references stay pinned. Admins can inspect usage. Selecting a different asset changes the entry's draft and preserves previous asset IDs.
- Content models displays the current schema. With `schema:write` and full schema visibility, create collections or singletons and append fields in a new schema version. New models default to private delivery. Existing entries are not migrated.
- Settings displays your effective scopes and policy. Admins can inspect audit records, revoke access, disable webhooks and change the independent approval requirement. The demo identity has no admin access.

## Manage entries and releases

Choose Edit in the bulk toolbar to send a proposed change for review with a note. Open Reviews to compare values, accept changes into drafts or reject with a reason. Calendar shows scheduled publication and expiration in local time. Open a published release to configure automatic unpublishing.

Select up to 50 visible entries from one model. The toolbar shows how many entries qualify for each action. Edit a shared scalar field, duplicate drafts, download the selected entries as JSON, or unpublish live entries. Unpublishing keeps drafts and revision history. Archive unpublished entries and restore them from Archive.

Choose Publish or Schedule to name a release and review the saved revisions together. Stage release saves the selection for later. A release pins the exact revisions selected. Stage a new release to include later edits. Open Releases to check blockers, preview revisions, approve, publish, change a schedule or cancel it. Scheduled publication requires a running scheduler, included in the demo.

In the editor, open Publishing options next to Publish to view the published version in Studio, schedule publication, stage a release or unpublish. Save draft changes first.

## Sign in with Supabase Auth

Use the email address and password of a confirmed user in the project's **Authentication → Users** list. A project administrator must grant the user a CMS identity with `content:read` or admin access. See [the hosted setup guide](../../docs/HOSTED.md) for the first admin grant. A Supabase dashboard account alone does not grant editorial access.

From a checkout with the preview dependencies installed, run

```sh
npm run studio:build
STUDIO_AUTH=supabase node --env-file=/path/to/cms.env --import tsx scripts/studio.ts
```

The environment file needs only `CMS_URL`, `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY`. For Edge Functions, use the complete API base ending in `/functions/v1/supacms`. This server listens on loopback. It forwards CMS requests using the editor's JWT and does not use any bootstrap credential in the file. It serves HTTP editing only. For WebSocket collaboration use a Node CMS with the Vite configuration below.

Open http://127.0.0.1:4312 and sign in. Administrators start in **Content models** when a project has no models. Choose **New model**, enter a model name and ID, then add at least one field. Choose **Create model**. On subsequent visits, Studio opens Home.

The client refreshes tokens in memory. Reloading or closing the tab discards the session. **Sign out** ends this session only. To remove CMS access, revoke the mapped identity in Settings.

For a separately built Studio, set `VITE_CMS_URL`, `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` together and allow the exact Studio origin in your CMS CORS configuration. All Vite variables are public. Never place access tokens, service keys or database passwords there.

## Connect to an existing API

Apply pending migrations with `npm run migrate` using the configured database owner before upgrading the API. Migration 002 adds discussion tables. Migration 003 adds field anchors and short-lived presence sessions. Start the CMS with the exact Vite origin on its CORS allowlist, for example `CORS_ALLOWED_ORIGINS=http://localhost:5173 npm run dev`. In another terminal run

```sh
VITE_CMS_URL=http://127.0.0.1:4310 npm run studio:dev
```

Open the Vite URL. Use an editor token or a Supabase user JWT mapped to a CMS identity. The client retains the credential in memory only. Reloading or opening a new tab requires signing in again. Do not put secrets in Vite variables or entry links. Grant content:read for browsing, content:write for drafts, preview:create for site previews and content:publish only to publishers. For projects requiring approval, stage a release and have an independent reviewer with `content:approve` approve it in Releases before publication.

## Edit together

Open the same saved draft in two browser sessions. **Live** means the Studio form and Visual editor are connected to a Yjs room. You can type in the same text field, see rich text selections and cursors and edit separate sections of a layout. Text edits merge by character. Simple choices and references use a single shared value. Saving writes the merged draft with revision checks. When multiple writers enable autosave, one connected editor handles the save.

Everyone in the room can see unsaved changes. Leaving a room does not undo changes that others have received. Save before the last editor leaves. The server keeps rooms in memory, with a 20-second grace period for an unexpected disconnect. A clean final exit or process restart discards unsaved room state.

Live editing needs full read and write access and WebSocket upgrades to the same Node process for an entry. **Local editing** keeps ordinary draft saves and conflict review available when live sync cannot connect. The Edge Function alone does not host rooms. See [deployment and reconnect details](../../docs/COLLABORATION.md).

## Build a page

In Content models, add a **page builder** field to a collection. Open a draft and use the Page builder shortcut above the fields. Add a hero, text, quote, call to action or image. Pick a section in the preview to edit it, reorder with the drag handles or move buttons and check the phone preview before saving. Choose **Make shared** to create a reusable draft. In **Reuse**, choose **Link** to keep a section connected or **Copy** for an independent version. **Detach** makes one linked occurrence local. If linking from another page for the first time, Studio creates the shared draft and updates that source draft in separate requests. Save the destination page to persist its link. A source conflict may leave a shared draft available in Reuse.

Linked sections are entries in the Shared sections collection. For an older layout, choose **Enable linked sections** in Content models and save a new model version. Existing copies stay independent until you link them. A saved shared edit refreshes linked previews across tabs. Other visible sessions check for new shared revisions every 15 seconds. Publish the shared entry to update published placements. A connected frontend must resolve each linked row’s `reference` through its delivery API and refresh cached content when the shared entry changes. Check that the Shared sections delivery policy fits the pages that use it.

The field is a keyed array with `x-cms-ui.widget` set to `page-builder`. See [the SDK schema](../client/src/layout.ts) and [Studio canvas](src/builder.tsx) for the section shapes. A connected website can use the SDK renderer and optional stylesheet.

## Crop images

Open a JPEG, PNG or WebP file in Media and choose **Crop and focal point**. Choose the subject on the image or use the horizontal and vertical controls, set the aspect ratio and zoom, and save a new version. Existing entries keep their original asset IDs. Choose the new version in an entry to use it. Focal coordinates are stored as fractions of the resulting width and height under `metadata.focalPoint`. Cropping exports a still frame up to 16 megapixels and 8,192 pixels per side. For remote storage the browser must be able to read the signed download URL across origins.

## In-context editing

In a saved demo article, choose **Open site**. Live previews start in **Edit** mode. Click a marked headline, summary or paragraph to type directly. In the first demo article, click the formatted paragraph below the story to open the same writing tools as Studio. Select the category or illustration to see its choices beside it. **Save draft** saves all pending changes together. **Cancel** or Escape restores all unsaved fields. Switch to **Preview** to hide the pencils and outlines. Selecting a layout section opens controls directly below it on the site. **Save shared draft** updates the shared entry. **Detach for this page** switches to an independent page draft. Finish pending text edits before opening block or section controls. The article cover asset still opens in Studio.

Use **Add block** below the article to choose a type and edit in place. Click an existing block to open its own fields. Reorder with the grip or move buttons, then **Save draft**. **Add section** opens the layout picker on the same page, even when the layout is empty.

**Copy context** copies JSON containing the entry, current revision, field pointer, block keys, type choices, count limits and model contract URL. It sends nothing to an AI service. Your own harness can discover containers directly via `GET /v1/agent/context` or MCP `get_agent_context`. See [the container guide](../client/README.md#block-containers).

In **Content models**, choose the **blocks** field type, select allowed types and set minimum and maximum counts. A minimum applies when the list exists. Check **Required** to require the field itself. Enable groups to give nested blocks their own rules. Choose **Configure** on a generated field to change its rules, then apply them and save a new model version. Existing revisions keep their original data. Check affected drafts before narrowing rules.

To test a separate harness against the disposable demo, point it at the loopback URL printed on startup. Read `/v1/agent/context` and select the article model's `containers`. For mutations include an `Origin` header matching the demo URL exactly, along with the normal idempotency key and revision checks. The demo supplies a local identity and resets on shutdown. Use a scoped management credential against your own server.

The demo article template renders lead containers before the article, body containers after the text and end containers after layout sections. The model designer configures one group level. Deeper nesting and custom template regions are available through the SDK.

Switching back to a clean Fields tab refreshes the entry. For your own website see [inline editing in the client guide](../client/README.md#editing-plain-text-on-a-live-page).

The demo renders an article template. Other models use a schema-driven preview with on-page block editing. Both update locally as you type. Clicking a preview field dispatches `supacms:inspect` with an entry ID and a JSON Pointer relative to the data object. Studio selects the corresponding form control. Both interaction paths use the same draft, validation and PATCH request.

For a connected frontend, register its preview target with the API and implement the existing one-use preview exchange. Choose the target and Live or Snapshot in Studio to open the saved version on that site. In a live preview, mark rendered fields and opt into Studio links. For example, in React

```tsx
import { fieldAttributes, fieldSource } from '@supacms/client/preview';

<h1 {...fieldAttributes(fieldSource(entry.id, 'title'))}>{entry.data.title}</h1>
```

Pass a fixed `studioUrl` to the site's existing preview dock, for example `mountPreviewDock({ context, studioUrl: 'http://localhost:5173/' })`. Fieldnotes reads `PUBLIC_STUDIO_URL` for this setting. To inspect the source, open Preview options, choose Inspect and select a marked field. Choose Edit in Studio to open the full form. The new tab receives only the entry ID and field path in its fragment. Frozen previews omit the edit link. The site should mount the dock only in an authenticated preview session.

## Current boundaries

- Search, sorting and status filtering apply to loaded entries. Use Load more to extend the list.
- Studio supports scalar controls, reference and asset pickers, Portable Text through ProseMirror and keyed blocks with typed fields and nested objects. Other complex values use JSON. Nested pointers focus the containing top-level field.
- Site editing requires an opt-in save callback for plain text and choices, plus a site-owned editor adapter for Portable Text. The demo uses a component adapter to edit sections on the site. These site controls save against the opening revision and do not join the Studio typing session. Concurrent editors can resolve conflicts at the top-level field. See [live editing transport](../../docs/COLLABORATION.md) for the Node server setup, room lifecycle and reconnect rules.
- Run `npm run studio:test` from the root with Playwright Chromium installed. Tests start their own disposable demo on port 14312.

## Visual composition and proposal previews

The article demo has a **Composition** field. Add a feature, testimonial, product grid, pair of columns or card grid. Choose the split and mobile stacking order on a two-column block. Drag a card between compatible columns on the canvas or use the move buttons in the field editor. A transfer keeps its key and checks both placement rules. The available moves are within a single parent layout. Grids adapt to their available width. Product grids store ordered entry references.

Open **Content models** and add a **registered blocks** field to reuse the definitions of an existing registered field. Select the allowed subset, placement and count limits. This takes a copy of the definitions from the selected version, including nested restrictions. Subsequent schema changes are explicit. The [registry guide](../client/README.md#registered-blocks-and-visual-composition) covers adding original definitions in code.

To try an external harness, start the Studio demo and run the following from the repository root using the matching port.

```sh
STUDIO_PORT=4312 node --import tsx scripts/compose-demo.ts
STUDIO_PORT=4312 node --import tsx scripts/compose-demo.ts --propose
```

The first command only reads and prints a proposed request. The second creates and validates a pending changeset and prints a local preview link. It leaves drafts and publication unchanged. Open **Reviews** and choose **Preview proposed page** for a valid pending entry change. The link works while the proposal is valid and pending on that demo server.

Use **Changes** to jump to an edit. Compare **Original** and **Proposed** or choose **Review** to see your decisions applied to the page. Pending changes remain visible. Each card includes the original and proposed values or an expandable comparison for a complex value. **Accept**, **Reject** and **Undo** affect only this tab until you decide every change and select **Save review**. Reloading clears unsaved choices. Declining every edit changes the final action to **Reject proposal**. The server validates accepted changes together and writes drafts in one transaction. Publishing remains a separate action.

The preview uses proposal snapshots for the article and any included products and shared sections. Other references still read current drafts. Edits to linked entries affect every use. Fields and entries that have no rendered position get separate cards above the page. See [selective review for custom sites](../client/README.md#selective-review-for-custom-sites) for the API.

## Menus, forms and common site blocks

Start the disposable Studio server and open `/articles/life-on-the-trail`. The **Explore** menu links to a weekend guide, a product and an author by entry ID. Their public paths are generated from the collection and title or name. Open `/_edit/story-6` to edit the example article. Choose **Edit menu** to edit the shared header. Saving updates Site settings on every draft page. Publish that singleton independently of the article. Use **Add to Composition** for a local navigation menu, image carousel, form, FAQ accordion or call to action. Items inside the block can be reordered and reviewed by stable key.

Open **View published page** to try the links, dropdowns, gallery and form. Only published forms send responses. Use test data in the demo. Responses appear in the private **Form submissions** collection, which the auto-authenticated demo editor can access. The demo is loopback-only and discards its database on shutdown.

For new projects, choose **Content models** → **registered blocks** → **SupaCMS · Built-in site blocks**. Pick the permitted types and limits. The built-in source is available even when there are no existing registered fields. External frontends can reuse the [SDK schemas and native HTML form handler](../client/README.md#built-in-site-blocks).

## Navigation and custom blocks

Open **Navigation** in the sidebar or command palette, or bookmark `#navigation`. Select **Main navigation** in the demo to edit the existing header. Choose **Add to Menu items** to add a link or dropdown, drag to reorder, then save and publish the settings entry. **New shared menu** creates a separate singleton for a new location. Wire that location into your own site template. See the [menu workflow and integration audit](../../docs/DEMO-PORTABILITY.md).

Under **Content models → New model**, choose a collection or singleton. Add a field of type **custom blocks** and define the name, ID and properties of each block. Choose text, number, integer, boolean, image or rich text and mark required properties. **Registered blocks** lets you mix new definitions with selected blocks from a built-in source or another saved field. Configure an existing field to add types or adjust its allowed list and limits. Existing types retain their property definitions. Changing a saved property's shape requires a schema version through the API and may require data migration.

## Linking to content

In a menu, dropdown or call to action, use **Choose page** next to Destination. Search published content by title, path or ID, or filter by model. The picker uses publicly visible entries with a route. The demo also supplies a template for public entries without a path. Use **Change page** to retarget an internal link, or **Use URL** to enter an address manually. An empty link label takes the selected title. A custom label stays in place.

Studio shows the generated URL below the entry title. Public and authenticated models get readable URLs by default. Add an optional **page path** field in Content models to override the default with a unique path such as `/about`. Publish the change to activate the new address and redirect the old one. Your frontend must serve that path. Choose the **Link** property type when designing custom blocks. Legacy fields that only accept strings store the current address, as indicated in the picker.
