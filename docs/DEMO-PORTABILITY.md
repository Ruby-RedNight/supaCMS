# Using Studio and the demo features on another site

Studio connects to your project with a scoped management identity. The local demo starts a temporary CMS with automatic sign-in and in-memory media. Keep that server on loopback. Ship the public client package and your site's own templates and authentication.

| Feature | What ships | What the site supplies |
| --- | --- | --- |
| Collections, singletons and block definitions | Studio **Content models**, the model contract API and SDK registries | Schema write permission and a choice of public, authenticated or private delivery |
| Shared and per-page navigation | Studio **Navigation**, `headerMenuSchema`, HTML links and keyboard-accessible dropdowns | Include the published menu field in your header or footer. The sample header uses the settings singleton. |
| Forms | Native HTML, optional inline feedback, validation against the published block and a Fetch request handler | Install `submissionModel`, mount the handler with a scoped writer and explicitly allow the collecting fields. Add site-specific abuse controls. |
| Carousel, FAQ and calls to action | Native HTML, optional CSS and browser enhancements | Include the renderer in the template. Supply published images and destinations. |
| Groups, columns, grids, features, testimonials and sections | SDK schemas, responsive styles and HTML rendering | Choose field placement and theme. Supply a catalog model for product grids. Create and publish linked section entries. |
| Custom blocks | Studio builds typed properties and the SDK can render them from their saved schema | Supply the field schema at build time or from trusted server code. Supply a custom renderer for bespoke layouts. |
| Inline editing and rich text | Preview dock, source markers, editing sessions, rich text rendering and Studio controls | Authenticate editors, handle saves and mount field-specific controls. The demo's React canvas, drag handles and rich text editor are Studio UI. |
| Visual change review | Changeset API, SDK review planning and Studio decisions | Connect page locations and proposal snapshots to the site. The floating review cards are part of Studio. |
| Collaboration | Studio live editing and the Node collaboration server | Configure WebSocket upgrades and identities. A static site or Edge Function alone cannot host a room. |

## Menu workflow

Open **Navigation** in the sidebar or command palette. Select a shared menu, then choose **Add to Menu items** and either **Link** or **Dropdown**. Inside a dropdown use **Add to Links**. Drag rows or use their arrow buttons to reorder. Save the draft and publish the owning entry when ready. Publishing a settings singleton includes all its pending fields.

**New shared menu** creates a public singleton model with a single menu field. Saving the draft creates its entry. Assign it to a site location by loading its model ID in the shared template. Page menus belong to individual entries and publish with those pages.

## Verification

- `npm run sdk:check` exercises independent renderers, references, schema validation helpers and form handling.
- `npm run studio:test` covers creating a collection and custom block, on-page editing, publishing, menu authoring, submissions and proposal review.
- `npm run test:astro` builds the separate Fieldnotes site and exercises the five built-in site blocks, native form submission and preview isolation.

See the [client integration guide](../packages/client/README.md#built-in-site-blocks) and [Studio guide](../packages/studio/README.md).
