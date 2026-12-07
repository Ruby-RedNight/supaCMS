# Composable content recipes

## A page is an ordinary entry

A `page` model can have `title`, an annotated `route`, and keyed `sections`. The same pattern applies to a lesson, product, or onboarding flow. Model identity does not need special Page behavior in the core.

For “Blog with text, a slideshow, and recent articles,” embed the text and slideshow in the page. Store articles as independent entries. Represent the listing as a section describing which articles to select. The page owns section ordering; articles retain their own revisions.

The accompanying JSON defines four pinned component schemas and four ordinary models. Register each `components[]` body at `POST /v1/components`, each `models[]` body at `POST /v1/models`, then propose `seed` at `POST /v1/changesets`. The example deliberately creates referenced entries in the same changeset: forward references are supported there. Review before committing. None of these steps publishes content.

## Embedded or shared

A slideshow embedded in `/sections` is part of that entry's revision. Each slide has its own stable key, but is not an independently published entry. Optional `image` fields reference finalized CMS assets; omit them until assets exist. Reserve/upload/finalize assets through the deployed API before referencing them. The fixture uses text slides so it can run without Storage.

A `shared-message` entry referenced by a `shared-message` section can be reused. Editing its text changes that shared draft; publishing it affects consumers reading its current published revision. To change one page only, create a separate target and repoint that page, or replace the reference with an embedded section if the page schema permits it. Do not silently edit the shared original.

A page can reference an already-published article without republishing it. When introducing a new target, publish source and target in one release or publish the target first. A page's revision does not itself pin referenced entries to exact revisions; a frozen preview captures a revision set.

## Automatic and curated listings

The example's `article-list` component permits either:

- `mode: "latest"`, a bounded `limit`, and a fixed supported sort field;
- `mode: "selected"`, an ordered keyed array of article references.

These fields are **application conventions**. The CMS does not automatically execute a query stored inside a section. A consuming client translates the latest mode into a query such as the fixture's `latestQuery`, using published or preview query endpoints consistently. The example `publishedAt` is an authored content field, not the CMS publication timestamp.

Curated references enforce target existence and publication dependencies. A latest query has no explicit graph edge to every matching article; future articles can change its result without changing the page. Release dependency review cannot infer those dynamic results. Execute the query against the frozen preview when reviewing a release and paginate with the returned cursor where needed.

## Schema boundaries and evolution

Use `_type` constants to distinguish variants and `additionalProperties:false` to catch accidental fields where a closed shape is appropriate. Bound section count and nesting to the intended application. The current profile excludes recursive schemas/components; use explicit bounded menu levels or separate referenced entries when hierarchy requires it.

Component versions are pinned into model versions. Registering slideshow version 2 does not change an existing model that pins version 1. Adopt the new version through a new model schema version, then migrate affected entries through reviewed changesets. Existing revisions retain their historical schemas.

The current rich-text profile supports text blocks and link annotations, not arbitrary image/slideshow blocks. Use mixed structured sections around rich-text sections for those widgets. Adding a new section type requires coordinated support in consuming applications; the CMS validates structure but does not supply rendering.
