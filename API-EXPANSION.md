# supaCMS content API expansion

The core remains a single-project API over PostgreSQL. Supabase supplies the database, verified Auth identities and private Storage. Ingestion is a separate future client. All new mutations use the existing scoped authentication, idempotency, transaction and audit boundaries.

## Links, references and previews

Model annotations:

```json
{
  "type": "object",
  "properties": {
    "title": { "type": "string" },
    "route": { "type": "string", "x-cms-path": true },
    "author": { "type": "string", "x-cms-reference": "author" },
    "next": { "x-cms-link": { "models": ["article"] } },
    "body": { "x-cms-richtext": true }
  },
  "required": ["title"]
}
```

An internal link is `{ "_type":"link", "kind":"internal", "entry":"article-id", "fragment":"section" }`. An external link is `{ "_type":"link", "kind":"external", "href":"https://example.com" }`. IDs are stable; routes belong to revisions. Only http, https, mailto and tel external URLs are allowed; credentials and control characters are rejected. Internal references are checked on save and again at publication. Related unpublished entries can publish together in an atomic release. Archiving and unpublishing protect dependencies.

`POST /v1/content/resolve` takes `{ "path":"/stories/old-route" }` and returns a visible entry and whether the frontend should redirect. Publishing a path change retains the old path as a redirect to the entry's current visible route. The frontend owns its actual HTTP redirects and route handlers; there is no prescribed site template.

`POST /v1/content/query` resolves published references. `/v1/query` uses the caller's draft access. `/v1/preview/query` and `/v1/preview/resolve` use the preview token's immutable manifest or live-root perspective. No inaccessible target is expanded. An internal link with no visible route returns `href:null, status:"unavailable"`; clients should render plain text. Frozen previews never fall through to current redirects.

The rich-text profile follows [Portable Text](https://www.portabletext.org/specification/): keyed text blocks, keyed spans, decorators, and link mark definitions. It supports normal/h1/h2/h3/blockquote styles and list metadata. Custom inline objects and arbitrary embedded block types are not part of this initial profile. Reusable JSON Schema components remain available for other structured widgets. The Fieldnotes demo renders a small text-and-link subset with React escaping, without injecting HTML.

## Queries and patches

```json
{
  "model": "article",
  "where": { "and": [
    { "path":"/category", "op":"eq", "value":"Engineering" },
    { "path":"/featured", "op":"exists", "value":true }
  ] },
  "order": [{ "path":"/title", "direction":"asc" }],
  "select": ["/title", "/next"],
  "expand": 1,
  "include": ["/next"],
  "limit": 25
}
```

Results contain `items`, total matches, a query-bound `next_cursor`, a normalized `included` map, and resolved `links`. Comparisons use PostgreSQL JSONB semantics. Operators: eq/ne/gt/gte/lt/lte/contains/in/text/exists, combined with and/or. Text is a literal case-insensitive substring; `search` uses PostgreSQL's simple-language full-text index. Defaults: 25 entries, no expansion; maximum 100 entries, 3 sort fields, depth 3, 100 expanded edges, 40 filter nodes. A stable entry-ID tie-breaker provides keyset pagination. Editing between pages can change membership; use snapshot previews when a fixed revision set matters.

`POST /v1/entries/{id}/patch` takes `expected_revision` and 1–100 operations. Supported operations: set, unset, test, insert and move. JSON pointers address fields; `/blocks/@stable-key/text` addresses a keyed array item. Insert/move accept before/after anchors. Duplicate keys, missing anchors, unsafe property names and stale revisions fail without partial writes. Declare `x-cms-keyed:true` on structured arrays to enforce stable keys. A changeset operation can be `entry.patch`; proposals normalize it into the immutable resulting data and diff.

The patch design draws on [Sanity's precise patch operations](https://www.sanity.io/docs/content-lake/http-patches), and reference writes on [Strapi's explicit relations](https://docs.strapi.io/cms/api/rest/relations). Their backend implementations have not been copied.

## Authorization and languages

`POST /v1/identities` maps an existing Supabase Auth subject UUID to an explicit CMS credential grant. The official Supabase SDK verifies JWT signatures through `getClaims`; the adapter additionally checks issuer, audience, expiry and authenticated role. User-editable metadata never grants CMS access. Revoking the CMS credential invalidates future management requests and scheduled authority. Existing preview capabilities retain their issued grants until their own expiry/revocation.

`PUT /v1/credentials/{id}/policy` accepts `own_only`, `read_fields`, and `write_fields`. Field lists name top-level fields. Queries cannot filter or sort on unreadable fields; full-text search requires all-field read access. Patch test operations require field read permission. The public published API is intentionally public: these are management/preview restrictions, not a mechanism to hide fields after publishing them. Use separate public models for secrets. Schema discovery reveals field definitions, never private record values. Admin grants bypass content policies.

Run `ops/runtime-role.sql` as the migration owner after migrations. It provisions a non-owner runtime role without DDL, superuser, cross-schema or bypass-RLS authority. Supply its password from the operator's secret manager. Set the API and workers' `DATABASE_URL` to that role; use separate owner credentials for migrations. Never expose the `cms` schema via PostgREST or grant its runtime role to browser identities.

`PUT /v1/locales/{code}` configures a language and optional fallback. `PUT /v1/entries/{id}/locale` assigns an unpublished entry to a same-model translation group, before previews are created. The assignment is immutable: create another entry for another language. Each entry has independent draft, publication, release and schedule behavior. Queries accept `locale` and `fallback:true`; the closest visible translation wins, with no duplicate siblings. Rich-text links remain explicit entry references; they are not automatically retargeted to another translation.

## Lifecycle, portability and hooks

Archive/unarchive endpoints preserve immutable history and enforce revision preconditions. Archived entries disappear from normal delivery and cannot be edited or published. Discovery endpoints cover archives, entry history, releases and audit records. This is reversible content removal; hard deletion of immutable revision/audit history is not exposed.

`POST /v1/migrations/propose` applies a patch to up to 50 explicit source revisions, producing a changeset. Review its diff and validation before committing. There is no HTTP endpoint that executes arbitrary migration code.

`POST /v1/environment/export` exports up to 50 selected draft records and their current resolved schemas. Import takes that bundle plus destination `expected_revisions`; it creates missing models and stages a changeset. Different destination schemas are a conflict, not silently overwritten. References to records outside a bundle must already exist at the destination or be imported together. These content bundles omit credentials, assets' bytes, histories, schedules, locale assignments and publication state. They are promotion building blocks, not complete backups or database clones.

Trusted application hooks are configured in server code:

```ts
createApp(db, { hooks: {
  article: [({ data }) => ({ ...data, title: data.title.trim() })]
}});
```

Hooks run after the caller's field-write check and before final schema/reference validation, inside the write transaction. This supports normalization, validation and computed fields. Keep them deterministic, bounded and free of external side effects. Changeset commit runs hooks and can fail even if its earlier schema-only validation succeeded; inspect resulting revisions before staging publication. Use the durable outbox for external effects. The design follows [Payload's server lifecycle hooks](https://payloadcms.com/docs/hooks/overview).

## Assets and delivery operations

Asset families group immutable IDs without replacing existing references. Usage reports include draft, published and historical uses. Duplicate discovery compares verified ETag/MIME/size and explicitly reports candidates, not guaranteed byte equality. Abandoning a pending upload immediately prevents new upload URLs and finalization. Maintenance deletes the object only after a three-hour delay; [Supabase upload capabilities expire after two hours](https://supabase.com/docs/reference/javascript/file-buckets-createsigneduploadurl). Cleanup is retryable and preserves metadata. Ready assets and their references remain immutable.

Public content GETs use ETags and `public, max-age=0, must-revalidate`; drafts, previews and signed asset URLs remain `no-store`. There is no long-lived CDN cache that could accidentally extend a publication past expiration. `GET /v1/content-version` reads a transactionally maintained publication counter for state invalidation, avoiding a scan of published pointers. `SupaCMS.subscribe(callback,{signal})` polls it (default two seconds), initially calling back and then on changes. Consumers refetch queries; this is not an every-mutation stream and is not Supabase Realtime WebSocket delivery. A polling error rejects the subscription; reconnect using your application's retry policy. Signed webhooks remain the durable event delivery option.

`API_RATE_LIMIT_PER_MINUTE` defaults to 600 requests/minute for each of three independent buckets: public delivery, preview reads, and management. Each bucket is shared across API instances using Postgres. Set 0 only to disable it deliberately, or increase it for your workload. A perimeter per-client limiter is still appropriate for a public deployment. Queries have complexity caps; hosted transactions have 10-second statement and 5-second lock timeouts. `/v1/observability` reports per-process request counters and database worker queues. Retention maintenance removes expired idempotency results (minimum seven-day retry window) and idle rate buckets; audit remains append-only.

`GET /v1/models/types` generates TypeScript from the current allowed schemas using openapi-typescript. `/v1/models/{id}/contract` exposes a model-specific creation schema. MCP loads the allowed models at startup and adds `create_content_<model>` tools; restart after schema changes. Every call is still revalidated against current server schemas and grants.

## Hosted verification and recovery

Local tests cover Postgres semantics through PGlite, cryptographically signed JWT/JWKS verification, HTTP contracts, restricted runtime-role execution, SDK subscriptions and MCP calls. Storage/webhook tests use adapters, not real external services. `scripts/verify-hosted.ts` is ready for a disposable hosted staging project: set CMS_URL, an admin CMS_TOKEN, and CMS_VERIFY_STAGING=true. It checks eight simultaneous conflicting writes and twenty parallel public reads, reporting latency. It creates retained staging content and does not run automatically.

No hosted Supabase credentials were available for this implementation. Run that harness against the actual deployment, then verify a real Auth login, Storage upload/finalize/cleanup, webhook delivery and worker restart/lease recovery before production rollout.

For disaster recovery, use the Supabase project's database backup/PITR facilities plus a separate backup of Storage object bytes and the webhook encryption key. Restore into an isolated staging project first. Restore the CMS schema, tables, sequences and migration ledger together; rerun the runtime-role grants; configure Auth subject mappings for that environment; pause publication/webhook workers until schedules and destinations have been reviewed. Verify references, published pointers and asset availability before directing traffic to the restore. Content exports alone cannot restore a project.

## Simplified preview integration

See [PREVIEW-API.md](PREVIEW-API.md) for the preview-bound SDK, server cookie adapter, scoped watched-entry invalidation, session context, release review, and migration 008 upgrade instructions.
