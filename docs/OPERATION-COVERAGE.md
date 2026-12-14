# Generated operation coverage

Regenerate with `npm run capabilities:generate`; verify drift with `npm run capabilities:check`. Generated from OpenAPI and the actual connected MCP catalogs. Every row is available through HTTP, the generated SDK path surface, and full MCP. Scope is the declared minimum; model grants, ownership, field policies, preview scope and independent approval still apply. Generic tool visibility does not confer authority. Workflow validation, tests and remaining gaps are in [the baseline](AGENT-BASELINE.md).

115 HTTP operations; 117 full MCP tools and 27 editorial tools with no models. Full MCP additionally generates one `create_content_<model>` tool per authorized model. MCP tools without an `idempotency_key` get a fresh key per call; supply one to make retries deterministic. The same catalog is served over stdio (`@supacms/mcp`) and stateless Streamable HTTP at `/mcp?profile=editorial|full`, where discovery returns full tool definitions to call directly. Both profiles include `refresh_cms_schema` and `discover_cms_tools`, MCP-only discovery operations. Editorial agents can load any group without restarting; selecting another replaces the extra group while preserving base tools. This inventory proves surface coverage, not successful agent completion.

| Workflow | HTTP / SDK path | Full MCP tool | Authority | Idempotency key | Editorial |
| --- | --- | --- | --- | --- | --- |
| delivery | `GET /v1/content-version` | `get_content_version` | public | — | load group |
| operations | `GET /v1/observability` | `get_observability` | admin | — | load group |
| operations | `POST /v1/maintenance/retention` | `run_retention` | admin | HTTP required; MCP optional | load group |
| identity | `GET /v1/me` | `get_me` | identity | — | load group |
| modeling | `GET /v1/models` | `list_models` | content:read | — | base |
| modeling | `POST /v1/models` | `create_model` | schema:write | HTTP required; MCP optional | load group |
| modeling | `PATCH /v1/models/{id}` | `update_model` | schema:write | HTTP required; MCP optional | load group |
| modeling | `GET /v1/models/{id}/versions` | `list_model_versions` | content:read | — | load group |
| modeling | `POST /v1/models/{id}/versions` | `create_model_version` | schema:write | HTTP required; MCP optional | load group |
| modeling | `GET /v1/models/{id}/versions/{version}` | `get_model_version` | content:read | — | load group |
| modeling | `GET /v1/models/types` | `get_model_types` | content:read | — | load group |
| modeling | `GET /v1/models/{id}/contract` | `get_model_contract` | content:read | — | base |
| editing | `GET /v1/entries` | `list_entries` | content:read | — | base |
| editing | `POST /v1/entries` | `create_entry` | content:write | HTTP required; MCP optional | load group |
| editing | `GET /v1/entries/{id}` | `get_entry` | content:read | — | base |
| editing | `PUT /v1/entries/{id}` | `replace_entry` | content:write | HTTP required; MCP optional | load group |
| editing | `PATCH /v1/entries/{id}` | `patch_entry` | content:write | HTTP required; MCP optional | load group |
| editing | `GET /v1/entries/{id}/structure` | `get_entry_structure` | content:read | — | base |
| editing | `GET /v1/entries/{id}/revisions/{revision}` | `get_entry_revision` | content:read | — | load group |
| editing | `GET /v1/entries/{id}/diff` | `diff_entry` | content:read | — | load group |
| editing | `POST /v1/entries/{id}/restore` | `restore_entry` | content:write | HTTP required; MCP optional | load group |
| publication | `POST /v1/entries/{id}/publish` | `publish_entry` | content:publish | HTTP required; MCP optional | load group |
| publication | `POST /v1/entries/{id}/unpublish` | `unpublish_entry` | content:publish | HTTP required; MCP optional | load group |
| editing | `GET /v1/singletons/{model}` | `get_singleton` | content:read | — | load group |
| delivery | `GET /v1/content` | `list_delivered_entries` | authenticated | — | load group |
| delivery | `GET /v1/content/{id}` | `get_delivered_entry` | authenticated | — | load group |
| delivery | `GET /v1/content/singletons/{model}` | `get_delivered_singleton` | authenticated | — | load group |
| preview | `POST /v1/preview-targets` | `create_preview_target` | admin | HTTP required; MCP optional | load group |
| preview | `GET /v1/preview-targets` | `list_preview_targets` | preview:create | — | load group |
| preview | `POST /v1/preview-sessions` | `create_preview` | preview:create | — | base |
| preview | `GET /v1/preview-sessions` | `list_previews` | preview:create | — | base |
| preview | `DELETE /v1/preview-sessions/{id}` | `revoke_preview` | preview:create | HTTP required; MCP optional | base |
| preview | `POST /v1/preview-exchanges` | `exchange_preview_code` | public | — | load group |
| preview | `GET /v1/preview/content/{id}` | `get_preview_content` | preview token | — | base |
| proposals | `POST /v1/changesets` | `propose_changeset` | content:write | HTTP required; MCP optional | base |
| proposals | `GET /v1/changesets` | `list_changesets` | content:read | — | base |
| proposals | `GET /v1/changesets/{id}` | `get_changeset` | content:read | — | load group |
| proposals | `GET /v1/changesets/{id}/review` | `review_changeset` | content:read | — | base |
| proposals | `POST /v1/changesets/{id}/commit` | `commit_changeset` | content:write | HTTP required; MCP optional | base |
| proposals | `POST /v1/changesets/{id}/reject` | `reject_changeset` | content:write|content:approve | HTTP required; MCP optional | base |
| publication | `POST /v1/releases` | `stage_release` | content:write | HTTP required; MCP optional | base |
| publication | `GET /v1/releases` | `list_releases` | content:read | — | base |
| publication | `GET /v1/releases/{id}` | `get_release` | content:read | — | base |
| publication | `GET /v1/releases/{id}/review` | `review_release` | content:read | — | base |
| publication | `POST /v1/releases/{id}/publish` | `publish_release` | content:publish | HTTP required; MCP optional | base |
| automation | `POST /v1/releases/{id}/schedule` | `schedule_release` | content:publish | HTTP required; MCP optional | load group |
| automation | `GET /v1/releases/{id}/schedule` | `get_release_schedule` | content:read | — | load group |
| automation | `DELETE /v1/releases/{id}/schedule` | `cancel_release_schedule` | content:publish | HTTP required; MCP optional | load group |
| automation | `GET /v1/release-schedules` | `list_release_schedules` | content:read | — | load group |
| proposals | `GET /v1/agent/context` | `get_agent_context` | content:read | — | base |
| delivery | `POST /v1/content/query` | `query_content` | authenticated | — | base |
| delivery | `POST /v1/query` | `query_drafts` | content:read | — | base |
| preview | `POST /v1/preview/query` | `query_preview` | preview token | — | base |
| delivery | `POST /v1/content/resolve` | `resolve_route` | authenticated | — | load group |
| preview | `POST /v1/preview/resolve` | `resolve_preview_route` | preview token | — | base |
| identity | `POST /v1/identities` | `grant_identity` | admin | HTTP required; MCP optional | load group |
| identity | `POST /v1/credentials` | `create_credential` | admin | — | load group |
| identity | `GET /v1/credentials` | `list_credentials` | admin | — | load group |
| identity | `DELETE /v1/credentials/{id}` | `revoke_credential` | admin | HTTP required; MCP optional | load group |
| identity | `PUT /v1/credentials/{id}/policy` | `set_credential_policy` | admin | HTTP required; MCP optional | load group |
| preview | `GET /v1/preview/context` | `get_preview_context` | preview token | — | base |
| preview | `POST /v1/preview/version` | `get_preview_version` | preview token | — | load group |
| localization | `GET /v1/locales` | `list_locales` | content:read | — | load group |
| localization | `PUT /v1/locales/{id}` | `set_locale` | admin | HTTP required; MCP optional | load group |
| localization | `PUT /v1/entries/{id}/locale` | `set_entry_locale` | content:write | HTTP required; MCP optional | load group |
| editing | `POST /v1/bulk/archive` | `archive_entries` | content:write | HTTP required; MCP optional | load group |
| editing | `POST /v1/bulk/unarchive` | `unarchive_entries` | content:write | HTTP required; MCP optional | load group |
| publication | `POST /v1/bulk/unpublish` | `unpublish_entries` | content:publish | HTTP required; MCP optional | load group |
| editing | `POST /v1/entries/{id}/archive` | `archive_entry` | content:write | HTTP required; MCP optional | load group |
| editing | `POST /v1/entries/{id}/unarchive` | `unarchive_entry` | content:write | HTTP required; MCP optional | load group |
| editing | `PUT /v1/entries/{id}/presence` | `update_entry_presence` | content:read | — | load group |
| editing | `GET /v1/discussions` | `list_my_discussions` | content:read | — | load group |
| editing | `GET /v1/entries/{id}/discussions` | `list_entry_discussions` | content:read | — | load group |
| editing | `POST /v1/entries/{id}/discussions` | `start_entry_discussion` | content:write|content:approve | HTTP required; MCP optional | load group |
| editing | `PATCH /v1/entries/{id}/discussions/{thread}` | `update_entry_discussion` | content:write|content:approve | HTTP required; MCP optional | load group |
| editing | `GET /v1/entries/{id}/history` | `list_entry_history` | content:read | — | load group |
| editing | `GET /v1/archives` | `list_archives` | content:read | — | load group |
| operations | `GET /v1/audit` | `list_audit` | admin | — | load group |
| modeling | `POST /v1/migrations/propose` | `propose_migration` | admin | HTTP required; MCP optional | load group |
| transfer | `POST /v1/environment/export` | `export_environment` | admin | — | load group |
| transfer | `POST /v1/environment/import` | `import_environment` | admin | HTTP required; MCP optional | load group |
| assets | `GET /v1/asset-families` | `list_asset_families` | asset:read | — | load group |
| assets | `PUT /v1/asset-families/{id}` | `update_asset_family` | asset:write | HTTP required; MCP optional | load group |
| assets | `GET /v1/asset-families/{id}` | `get_asset_family` | asset:read | — | load group |
| assets | `GET /v1/assets/{id}/usage` | `get_asset_usage` | admin | — | load group |
| assets | `GET /v1/assets/{id}/duplicates` | `get_asset_duplicates` | asset:read | — | load group |
| assets | `POST /v1/maintenance/assets` | `cleanup_assets` | admin | HTTP required; MCP optional | load group |
| modeling | `POST /v1/components` | `create_component` | schema:write | HTTP required; MCP optional | load group |
| modeling | `GET /v1/components` | `list_components` | content:read | — | load group |
| editing | `GET /v1/entries/{id}/references` | `get_entry_references` | content:read | — | load group |
| identity | `GET /v1/policy` | `get_policy` | admin | — | load group |
| identity | `PUT /v1/policy` | `update_policy` | admin | HTTP required; MCP optional | load group |
| approval | `POST /v1/releases/{id}/approve` | `approve_release` | content:approve | HTTP required; MCP optional | load group |
| approval | `DELETE /v1/releases/{id}/approval` | `revoke_release_approval` | content:approve | HTTP required; MCP optional | load group |
| approval | `GET /v1/releases/{id}/approval` | `get_release_approval` | content:read | — | load group |
| assets | `POST /v1/assets` | `create_asset` | asset:write | HTTP required; MCP optional | load group |
| assets | `GET /v1/assets` | `list_assets` | asset:read | — | load group |
| assets | `GET /v1/assets/{id}` | `get_asset` | asset:read | — | load group |
| assets | `DELETE /v1/assets/{id}` | `abandon_asset` | asset:write | HTTP required; MCP optional | load group |
| assets | `POST /v1/assets/{id}/upload-url` | `create_asset_upload_url` | asset:write | — | load group |
| assets | `POST /v1/assets/{id}/finalize` | `finalize_asset` | asset:write | HTTP required; MCP optional | load group |
| assets | `GET /v1/assets/{id}/url` | `get_asset_url` | asset:read | — | load group |
| assets | `GET /v1/content/assets/{id}/url` | `get_delivered_asset_url` | authenticated | — | load group |
| preview | `GET /v1/preview/assets/{id}/url` | `get_preview_asset_url` | preview token | — | load group |
| operations | `POST /v1/webhooks` | `create_webhook` | admin | — | load group |
| operations | `GET /v1/webhooks` | `list_webhooks` | admin | — | load group |
| operations | `DELETE /v1/webhooks/{id}` | `disable_webhook` | admin | HTTP required; MCP optional | load group |
| operations | `GET /v1/events` | `list_events` | admin | — | load group |
| operations | `GET /v1/webhooks/{id}/deliveries` | `list_webhook_deliveries` | admin | — | load group |
| operations | `POST /v1/webhooks/{id}/retry` | `retry_webhook` | admin | HTTP required; MCP optional | load group |
| automation | `GET /v1/release-expirations` | `list_release_expirations` | content:read | — | load group |
| publication | `POST /v1/releases/{id}/unpublish` | `unpublish_release` | content:publish | HTTP required; MCP optional | load group |
| automation | `POST /v1/releases/{id}/expiration` | `schedule_release_expiration` | content:publish | HTTP required; MCP optional | load group |
| automation | `GET /v1/releases/{id}/expiration` | `get_release_expiration` | content:read | — | load group |
| automation | `DELETE /v1/releases/{id}/expiration` | `cancel_release_expiration` | content:publish | HTTP required; MCP optional | load group |
