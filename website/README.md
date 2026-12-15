# supaCMS showcase + Fieldnotes

This directory contains the [public website](https://supacms-production.up.railway.app/) and [Fieldnotes](https://supacms-production.up.railway.app/demo). The public deployment uses a read-only snapshot. The [Astro reference app](../examples/fieldnotes/README.md) is a separate local workshop with a working CMS.

## Local development

From this directory with Node 24, run `npm ci` and `npm run dev`. No Supabase account or credentials are required. Use `npm test`, `npm run typecheck` and `npm run build:railway -- --include-downloads` to verify the static site.

## Optional live mode

In a separate development environment, configure `CMS_URL` and `DOGFOOD_KEY` in an ignored `.dev.vars` file for a running supaCMS gateway. See [the local integration guide](../DOGFOOD.md).

The website calls the protected HTTP gateway. The core API talks to Supabase PostgreSQL through its restricted runtime role. Supabase Storage holds private uploaded files. Node workers process scheduled publication and webhooks.

The writing playground provisions a one-hour CMS credential scoped to the `playground-page` model and entries owned by that identity. Its token stays in an HttpOnly cookie. Every read/write/publish reaches the core API. Published examples remain after the credential expires. The site never receives an admin CMS token or database credential.

`content/` contains bootstrap material only. It is published through the management API by the seed script; the live renderer reads those records from the API. The old `content:refresh` exporter is a legacy build-time utility and must not be run against this live website, as its public files would shadow delivery routes.

## Routes

`/docs`, `/docs/{guide}`, `/features/{feature}`, `/reference`, `/playground`, `/llms.txt`, `/llms-full.txt`, `/docs-text/{guide}.md`, `/demo`, and `/content/{entry}.json`.

## Fieldnotes feature example

At `/demo`, the reader view starts with the featured published story. Choose **Try a headline**, then **Save draft**, **Approve draft** and **Publish in demo**. Open **View data** at each step to compare the working copy and published revision. **Keep editing** cancels approval. **Reset** restores the original edition. Article pages link to the underlying published record.

The exercise is a browser simulation in both sample and live modes. The server passes only published cover fields to the interactive panel. Edits stay in component memory and are rendered as text. No editor account, write endpoint, API credential or storage is needed. The example requests in the inspector are never executed. The landscape illustrations come from the companion Astro Fieldnotes sample.

The live journal now demonstrates CMS full-text search and category queries at `/demo/library`, shared contributor references at `/demo/authors/{route}`, ordered `journal-collection` references at `/demo/collections/{route}`, structured code/comparison blocks, and published-record inspectors. The core script `scripts/upgrade-fieldnotes.ts` creates the additive schema versions and publishes the linked editorial release through HTTP. It preserves already-published entries when rerun. Verify the frontend with `node scripts/verify-fieldnotes.mjs` (optional `FIELDNOTES_URL`).

## Agent positioning and slideshow lab

`/demo/slideshow` renders an actual published slideshow record. Its isolated workspace sends proposals to the core API, reads a combined review, commits a draft for preview, and publishes only on an explicit action. `/docs/content-types` explains model creation, embedded versus referenced slides, keyed patches, and publication. Agent onboarding begins with `/v1/agent/context`; the compact MCP editorial profile and review endpoint are documented in the core's `AGENT-WORKFLOWS.md`.

Run `node scripts/verify-slideshow.mjs` against local development, or set `SLIDESHOW_SITE_URL`. The test creates retained isolated content and checks that the shared presentation stays unchanged.

## 1.1.1 developer preview

The homepage editor is a browser-only simulation. The suggested headline is bundled with the example. Editing, saving a draft, comparing versions, publishing and resetting never contact the management API. Reloading starts a fresh simulation. For the actual Studio and CMS, extract the source archive and run `npm run preview` with Node 24 and npm.

The static export checks the release manifest and SHA-256 inventory before bundling downloads. Use `npm run build:railway -- --include-downloads` for local acceptance. Check the printed link count and try the editor at desktop and phone widths. The bundled files match the published GitHub release.

The release includes Studio and upgrade guides in HTML, Markdown and the agent documentation, verified archives under public/downloads and the matching OpenAPI document. The local tarball dependency powers /demo/blocks. Keep the lockfile and download hashes together when replacing a release.

With no CMS_URL or an unconfirmed temporary trycloudflare.com URL the site serves a clearly labeled, read-only sample. It uses the bundled public editorial records and Fieldnotes examples. The sample sends no gateway credentials and accepts no writes. Use SHOWCASE_MODE=sample to force sample mode. For live operation configure a working durable gateway and DOGFOOD_KEY. Explicit SHOWCASE_MODE=live permits a verified temporary gateway. Live request failures never switch to sample data.

## Railway static website

The public [Railway site](https://supacms-production.up.railway.app) uses a read-only sample edition. Search runs in the browser. Live CMS writes and the playground session API require a server.

From this checkout with Node 24 and the Railway CLI signed in, run the following to refresh the existing website. The download flag makes **all release archives, including full source, public**. Omit it to link to the GitHub release instead.

```sh
npm ci
npm run test
npm run build:railway -- --include-downloads
(cd out/downloads && shasum -a 256 -c SHA256SUMS)
railway up out --path-as-root --no-gitignore --website --project "$RAILWAY_PROJECT_ID" --service "$RAILWAY_SERVICE_ID" --environment production --ci
```

Deploy only the generated `out` directory. The export validates internal links and emits clean URL rules in `vercel.json`.
