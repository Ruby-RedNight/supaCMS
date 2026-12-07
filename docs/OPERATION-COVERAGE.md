# Generated operation coverage

Regenerate with `npm run capabilities:generate`; verify drift with `npm run capabilities:check`. Generated from OpenAPI and the actual connected MCP catalogs. Every row is available through HTTP, the generated SDK path surface, and full MCP. Scope is the declared minimum; model grants, ownership, field policies, preview scope and independent approval still apply. Generic tool visibility does not confer authority. Workflow validation, tests and remaining gaps are in [the baseline](AGENT-BASELINE.md).

97 HTTP operations; 99 full MCP tools and 26 editorial tools with no models. Full MCP additionally generates one create tool per authorized model. Both profiles include `refresh_cms_schema` and `discover_cms_tools`, MCP-only discovery operations. Editorial agents can load any group without restarting; selecting another replaces the extra group while preserving base tools. This inventory proves surface coverage, not successful agent completion.

| Workflow | HTTP / SDK path | Full MCP tool | Authority | Idempotency key | Editorial |
| --- | --- | --- | --- | --- | --- |
| delivery | `GET /v1/content-version` | `get__v1_content_version` | public | — | load group |
| operations | `GET /v1/observability` | `get__v1_observability` | admin | — | load group |
| operations | `POST /v1/maintenance/retention` | `post__v1_maintenance_retention` | admin | required | load group |
| identity | `GET /v1/me` | `get__v1_me` | identity | — | load group |
| modeling | `GET /v1/models` | `get__v1_models` | content:read | — | load group |
| modeling | `POST /v1/models` | `post__v1_models` | schema:write | required | load group |
| modeling | `GET /v1/models/{id}/versions/{version}` | `get__v1_models_id_versions_version` | content:read | — | load group |
| editing | `GET /v1/entries` | `get__v1_entries` | content:read | — | load group |
| editing | `POST /v1/entries` | `post__v1_entries` | content:write | required | load group |
| delivery | `GET /v1/content` | `get__v1_content` | public | — | load group |
| modeling | `POST /v1/models/{id}/versions` | `post__v1_models_id_versions` | schema:write | required | load group |
| editing | `GET /v1/entries/{id}` | `get__v1_entries_id` | content:read | — | base |
| editing | `PUT /v1/entries/{id}` | `put__v1_entries_id` | content:write | required | base |
| editing | `GET /v1/entries/{id}/revisions/{revision}` | `get__v1_entries_id_revisions_revision` | content:read | — | load group |
| editing | `POST /v1/entries/{id}/restore` | `post__v1_entries_id_restore` | content:write | required | load group |
| publication | `POST /v1/entries/{id}/publish` | `post__v1_entries_id_publish` | content:publish | required | load group |
| delivery | `GET /v1/content/{id}` | `get__v1_content_id` | public | — | load group |
| preview | `POST /v1/preview-targets` | `post__v1_preview_targets` | admin | required | load group |
| preview | `GET /v1/preview-targets` | `get__v1_preview_targets` | preview:create | — | base |
| preview | `POST /v1/preview-sessions` | `post__v1_preview_sessions` | preview:create | — | base |
| preview | `POST /v1/preview-exchanges` | `post__v1_preview_exchanges` | public | — | base |
| preview | `GET /v1/preview/content/{id}` | `get__v1_preview_content_id` | preview token | — | base |
| preview | `POST /v1/preview-sessions/{id}/revoke` | `post__v1_preview_sessions_id_revoke` | preview:create | required | base |
| proposals | `POST /v1/changesets` | `post__v1_changesets` | content:write | required | base |
| proposals | `GET /v1/changesets/{id}` | `get__v1_changesets_id` | content:read | — | load group |
| proposals | `GET /v1/changesets/{id}/diff` | `get__v1_changesets_id_diff` | content:read | — | load group |
| proposals | `POST /v1/changesets/{id}/validate` | `post__v1_changesets_id_validate` | content:write | — | load group |
| proposals | `POST /v1/changesets/{id}/commit` | `post__v1_changesets_id_commit` | content:write | required | base |
| publication | `POST /v1/releases` | `post__v1_releases` | content:write | required | base |
| publication | `GET /v1/releases` | `get__v1_releases` | admin | — | base |
| publication | `GET /v1/releases/{id}` | `get__v1_releases_id` | content:read | — | base |
| publication | `POST /v1/releases/{id}/publish` | `post__v1_releases_id_publish` | content:publish | required | base |
| automation | `POST /v1/releases/{id}/schedule` | `post__v1_releases_id_schedule` | content:publish | required | load group |
| automation | `GET /v1/releases/{id}/schedule` | `get__v1_releases_id_schedule` | content:read | — | load group |
| automation | `POST /v1/releases/{id}/schedule/cancel` | `post__v1_releases_id_schedule_cancel` | content:publish | required | load group |
| automation | `GET /v1/release-schedules` | `get__v1_release_schedules` | content:read | — | load group |
| publication | `GET /v1/releases/{id}/review` | `get__v1_releases_id_review` | content:read | — | base |
| proposals | `GET /v1/agent/context` | `get__v1_agent_context` | content:read | — | base |
| proposals | `GET /v1/changesets/{id}/review` | `get__v1_changesets_id_review` | content:read | — | base |
| delivery | `POST /v1/content/query` | `post__v1_content_query` | public | — | base |
| delivery | `POST /v1/query` | `post__v1_query` | content:read | — | base |
| preview | `POST /v1/preview/query` | `post__v1_preview_query` | preview token | — | base |
| delivery | `POST /v1/content/resolve` | `post__v1_content_resolve` | public | — | load group |
| preview | `POST /v1/preview/resolve` | `post__v1_preview_resolve` | preview token | — | base |
| editing | `POST /v1/entries/{id}/patch` | `post__v1_entries_id_patch` | content:write | required | load group |
| identity | `POST /v1/identities` | `post__v1_identities` | admin | required | load group |
| identity | `PUT /v1/credentials/{id}/policy` | `put__v1_credentials_id_policy` | admin | required | load group |
| preview | `GET /v1/preview/context` | `get__v1_preview_context` | preview token | — | base |
| preview | `POST /v1/preview/version` | `post__v1_preview_version` | preview token | — | base |
| localization | `GET /v1/locales` | `get__v1_locales` | content:read | — | load group |
| localization | `PUT /v1/locales/{id}` | `put__v1_locales_id` | admin | required | load group |
| localization | `PUT /v1/entries/{id}/locale` | `put__v1_entries_id_locale` | content:write | required | load group |
| editing | `POST /v1/entries/{id}/archive` | `post__v1_entries_id_archive` | content:write | required | load group |
| editing | `POST /v1/entries/{id}/unarchive` | `post__v1_entries_id_unarchive` | content:write | required | load group |
| editing | `GET /v1/entries/{id}/history` | `get__v1_entries_id_history` | content:read | — | load group |
| editing | `GET /v1/archives` | `get__v1_archives` | content:read | — | load group |
| operations | `GET /v1/audit` | `get__v1_audit` | admin | — | load group |
| modeling | `POST /v1/migrations/propose` | `post__v1_migrations_propose` | admin | required | load group |
| transfer | `POST /v1/environment/export` | `post__v1_environment_export` | admin | — | load group |
| transfer | `POST /v1/environment/import` | `post__v1_environment_import` | admin | required | load group |
| modeling | `GET /v1/models/types` | `get__v1_models_types` | content:read | — | load group |
| modeling | `GET /v1/models/{id}/contract` | `get__v1_models_id_contract` | content:read | — | base |
| assets | `PUT /v1/asset-families/{id}` | `put__v1_asset_families_id` | asset:write | required | load group |
| assets | `GET /v1/asset-families/{id}` | `get__v1_asset_families_id` | asset:read | — | load group |
| assets | `GET /v1/assets/{id}/usage` | `get__v1_assets_id_usage` | admin | — | load group |
| assets | `GET /v1/assets/{id}/duplicates` | `get__v1_assets_id_duplicates` | asset:read | — | load group |
| assets | `POST /v1/assets/{id}/abandon` | `post__v1_assets_id_abandon` | asset:write | required | load group |
| assets | `POST /v1/maintenance/assets` | `post__v1_maintenance_assets` | admin | required | load group |
| modeling | `POST /v1/components` | `post__v1_components` | schema:write | required | load group |
| modeling | `GET /v1/components` | `get__v1_components` | content:read | — | load group |
| editing | `GET /v1/entries/{id}/references` | `get__v1_entries_id_references` | content:read | — | load group |
| identity | `POST /v1/credentials` | `post__v1_credentials` | admin | — | load group |
| identity | `POST /v1/credentials/{id}/revoke` | `post__v1_credentials_id_revoke` | admin | required | load group |
| identity | `GET /v1/policy` | `get__v1_policy` | admin | — | load group |
| identity | `PUT /v1/policy` | `put__v1_policy` | admin | required | load group |
| approval | `POST /v1/releases/{id}/approve` | `post__v1_releases_id_approve` | content:approve | required | load group |
| approval | `POST /v1/releases/{id}/approval/revoke` | `post__v1_releases_id_approval_revoke` | content:approve | required | load group |
| approval | `GET /v1/releases/{id}/approval` | `get__v1_releases_id_approval` | content:read | — | load group |
| assets | `POST /v1/assets` | `post__v1_assets` | asset:write | required | load group |
| assets | `GET /v1/assets` | `get__v1_assets` | asset:read | — | load group |
| assets | `GET /v1/assets/{id}` | `get__v1_assets_id` | asset:read | — | load group |
| assets | `POST /v1/assets/{id}/upload-url` | `post__v1_assets_id_upload_url` | asset:write | — | load group |
| assets | `POST /v1/assets/{id}/finalize` | `post__v1_assets_id_finalize` | asset:write | required | load group |
| assets | `GET /v1/assets/{id}/url` | `get__v1_assets_id_url` | asset:read | — | load group |
| assets | `GET /v1/content/assets/{id}/url` | `get__v1_content_assets_id_url` | public | — | load group |
| assets | `GET /v1/preview/assets/{id}/url` | `get__v1_preview_assets_id_url` | preview token | — | base |
| operations | `POST /v1/webhooks` | `post__v1_webhooks` | admin | — | load group |
| operations | `GET /v1/webhooks` | `get__v1_webhooks` | admin | — | load group |
| operations | `POST /v1/webhooks/{id}/disable` | `post__v1_webhooks_id_disable` | admin | required | load group |
| operations | `GET /v1/events` | `get__v1_events` | admin | — | load group |
| operations | `GET /v1/webhooks/{id}/deliveries` | `get__v1_webhooks_id_deliveries` | admin | — | load group |
| operations | `POST /v1/webhooks/{id}/retry` | `post__v1_webhooks_id_retry` | admin | required | load group |
| automation | `GET /v1/release-expirations` | `get__v1_release_expirations` | content:read | — | load group |
| publication | `POST /v1/releases/{id}/unpublish` | `post__v1_releases_id_unpublish` | content:publish | required | load group |
| automation | `POST /v1/releases/{id}/expiration` | `post__v1_releases_id_expiration` | content:publish | required | load group |
| automation | `GET /v1/releases/{id}/expiration` | `get__v1_releases_id_expiration` | content:read | — | load group |
| automation | `POST /v1/releases/{id}/expiration/cancel` | `post__v1_releases_id_expiration_cancel` | content:publish | required | load group |
