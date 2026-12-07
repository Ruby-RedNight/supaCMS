# Review, preview, and publish

## Exact revisions

1. Propose with `POST /v1/changesets`.
2. Inspect `GET /v1/changesets/{id}/review`. If invalid, fix the input in a new proposal. Validation does not reserve the current state.
3. Commit with `POST /v1/changesets/{id}/commit` and `{}`. The API rechecks revisions and writes all drafts or none. Save the returned `entries` receipt.
4. When publication is in scope, stage `POST /v1/releases` using those exact revisions and the current expected published pointers.

Example release body, assuming these values were just verified:

```json
{
  "id":"blog-launch",
  "entries":[
    {"entry":"recipe-blog","revision":2,"expected_published_revision":1},
    {"entry":"recipe-about","revision":1,"expected_published_revision":null}
  ]
}
```

`null` means currently unpublished. Do not substitute the latest draft for a reviewed revision. A new draft is not automatically included in an existing release. A committed changeset review is a historical receipt, not evidence that a later model schema or publication graph is valid.

## Shared references and publication

New referenced targets must already be published or be included in the same release. Stage the necessary exact revisions together. Already-published dependencies can remain outside the release; unrelated drafts remain excluded. Embedded sections publish with their containing entry. A dynamic query section is not an explicit dependency on every item it may return.

Use `GET /v1/releases/{id}/review` to inspect readiness. It reports current blockers but is not a reservation or an exhaustive content audit; publish rechecks. With independent approvals enabled, an authorized identity distinct from the release creator and selected revision authors must approve. Do not issue a second identity to simulate independence. If approval is missing, preserve the staged release and report that requirement.

## Preview the same content set

Discover registered targets through `GET /v1/preview-targets`. Create a release preview with:

```json
{"target":"existing-site-target","entry":"recipe-blog","release":"blog-launch","mode":"snapshot","expires_in":1800}
```

Send to `POST /v1/preview-sessions`. The root must belong to the release. The launch URL carries a short-lived one-use code; the frontend backend exchanges it at `/v1/preview-exchanges`, stores the preview credential server-side, and removes the code from the URL. Do not consume the code yourself if handing that launch URL to the user. Preview tokens belong only on preview endpoints, never management requests.

A release preview overlays exact release revisions on its captured published baseline. Use `/v1/preview/query` and `/v1/preview/resolve` consistently for sections, listings, and links. Do not mix them with public query results. A single-entry live preview includes only that root draft plus published content; it will not automatically show drafts of referenced entries.

If no suitable frontend target exists, report API validation and the missing visual preview integration. Do not invent a renderer or claim visual verification. A frozen content preview does not pin the application's build or external data sources.

## Publish and verify

When authorized and ready, `POST /v1/releases/{id}/publish` with `{}` publishes the manifest atomically. Inspect release status and public content/route/link results. Frontend cache invalidation and rendering are separate verification steps. Report exactly what was checked.

After a stale published pointer or immutable-manifest problem, inspect current state and stage a new release if appropriate; do not silently publish additional drafts. After a transport failure, inspect release status or retry the identical request with its original idempotency key. A successful publication changes selected pointers only; unrelated published content may have changed since preview capture.
