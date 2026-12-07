# Navigation, links, and settings

## Menu as an ordinary collection

Use a `navigation` model with a title and ordered keyed items. Each item contains a label and an annotated link. Create separate entries for primary navigation, footer navigation, or application sidebars. Do not infer menu order or membership from the Pages collection.

A menu may use a different label from its target's title. Page parentage, route nesting, and menu membership are separate relationships. For dropdowns, define a bounded group variant containing link items; the current schema profile cannot expand recursive component definitions.

The JSON recipe contains a flat navigation model and entries referencing Blog and About. All internal targets use stable entry IDs. Links can target any model allowed by the link annotation; the example deliberately permits `page` and `article` only.

## Link destination follows identity

An internal link value is:

```json
{"_type":"link","kind":"internal","entry":"recipe-about"}
```

An optional `fragment` names an anchor; the CMS does not verify the frontend renders that anchor. An external link is:

```json
{"_type":"link","kind":"external","href":"https://example.com"}
```

Annotate the owning schema with `x-cms-link` to activate validation and resolution. Plain URL strings and ordinary string IDs will not acquire this behavior automatically. Rich-text link annotations also participate in reference indexing.

Read resolved links from `/v1/content/query` or `/v1/preview/query`. A query returns entries, an `included` map when expansion is requested, and `links` by source entry and field path. Use returned link paths; they are not necessarily keyed patch paths. If a link has `href:null` and `status:"unavailable"`, avoid rendering a broken anchor.

When a target's annotated route changes and is published, subsequent public resolution returns the new route. The previous route becomes a redirect record. The frontend must implement the HTTP redirect and invalidate/rebuild cached pages as appropriate. Frozen previews retain their captured routes. Do not rewrite incoming menu links to copy the new URL.

## Site settings convention

A `site-settings` model can reference the homepage and navigation entries and hold logo/default metadata. Use a known entry ID for discovery if the project wants one settings entry. This is an application convention: the current model API does not enforce singleton cardinality. Do not invent a `singleton:true` schema flag or promise the database prevents a second entry.

For multiple sites, model site ownership explicitly and review routing requirements. Current public route conflict checking is project-wide; adding a `site` field does not automatically namespace routes by domain.
