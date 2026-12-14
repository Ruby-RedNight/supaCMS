/** Tool groups organize discovery only; the API remains the authorization boundary. */
export const mcpGroups = {
  modeling:
    'Create and evolve models, inspect contracts and generated types, and propose migrations.',
  assets:
    'Reserve uploads, finalize and inspect assets, manage families and recover failed uploads.',
  identity: 'Inspect identity, manage credentials, grants and publication policy.',
  preview: 'Create, exchange, inspect and revoke preview sessions and targets.',
  approval: 'Inspect, grant and revoke independent release approvals.',
  automation: 'Schedule, cancel and inspect publication and expiration.',
  publication: 'Stage, inspect, publish and unpublish releases and entries.',
  proposals: 'Discover agent context, propose, inspect, review, commit and reject changesets.',
  transfer: 'Export and import environment bundles.',
  operations: 'Inspect audit and observability, maintain data, and manage webhook delivery.',
  localization: 'Inspect and configure locales and assign entry localization.',
  delivery: 'Query and resolve published or authorized content.',
  editing: 'Create, inspect, patch, restore, archive and link draft entries.',
} as const;

export type McpGroup = keyof typeof mcpGroups;

export type McpOperation = {
  /** Stable semantic MCP tool name. */
  name: string;
  group: McpGroup;
  /** Always visible in the editorial profile without loading a group. */
  editorial?: true;
};

/** MCP-only tools that do not map to an HTTP operation. Both are editorial base tools. */
export const mcpDiscoveryTools = ['discover_cms_tools', 'refresh_cms_schema'] as const;

const E = true as const;

/** Every HTTP operation, keyed by `${method} ${path}`, has exactly one semantic tool. */
export const mcpOperations: Readonly<Record<string, McpOperation>> = {
  'get /v1/agent/context': { name: 'get_agent_context', group: 'proposals', editorial: E },
  'post /v1/changesets': { name: 'propose_changeset', group: 'proposals', editorial: E },
  'get /v1/changesets': { name: 'list_changesets', group: 'proposals', editorial: E },
  'get /v1/changesets/{id}': { name: 'get_changeset', group: 'proposals' },
  'get /v1/changesets/{id}/review': {
    name: 'review_changeset',
    group: 'proposals',
    editorial: E,
  },
  'post /v1/changesets/{id}/commit': {
    name: 'commit_changeset',
    group: 'proposals',
    editorial: E,
  },
  'post /v1/changesets/{id}/reject': {
    name: 'reject_changeset',
    group: 'proposals',
    editorial: E,
  },

  'get /v1/models': { name: 'list_models', group: 'modeling', editorial: E },
  'post /v1/models': { name: 'create_model', group: 'modeling' },
  'patch /v1/models/{id}': { name: 'update_model', group: 'modeling' },
  'get /v1/models/{id}/versions': { name: 'list_model_versions', group: 'modeling' },
  'post /v1/models/{id}/versions': { name: 'create_model_version', group: 'modeling' },
  'get /v1/models/{id}/versions/{version}': { name: 'get_model_version', group: 'modeling' },
  'get /v1/models/types': { name: 'get_model_types', group: 'modeling' },
  'get /v1/models/{id}/contract': {
    name: 'get_model_contract',
    group: 'modeling',
    editorial: E,
  },
  'post /v1/components': { name: 'create_component', group: 'modeling' },
  'get /v1/components': { name: 'list_components', group: 'modeling' },
  'post /v1/migrations/propose': { name: 'propose_migration', group: 'modeling' },

  'get /v1/entries': { name: 'list_entries', group: 'editing', editorial: E },
  'post /v1/entries': { name: 'create_entry', group: 'editing' },
  'get /v1/entries/{id}': { name: 'get_entry', group: 'editing', editorial: E },
  'get /v1/entries/{id}/structure': { name: 'get_entry_structure', group: 'editing', editorial: E },
  'put /v1/entries/{id}': { name: 'replace_entry', group: 'editing' },
  'patch /v1/entries/{id}': { name: 'patch_entry', group: 'editing' },
  'get /v1/entries/{id}/revisions/{revision}': { name: 'get_entry_revision', group: 'editing' },
  'get /v1/entries/{id}/diff': { name: 'diff_entry', group: 'editing' },
  'post /v1/entries/{id}/restore': { name: 'restore_entry', group: 'editing' },
  'post /v1/bulk/archive': { name: 'archive_entries', group: 'editing' },
  'post /v1/bulk/unarchive': { name: 'unarchive_entries', group: 'editing' },
  'post /v1/bulk/unpublish': { name: 'unpublish_entries', group: 'publication' },
  'post /v1/entries/{id}/archive': { name: 'archive_entry', group: 'editing' },
  'post /v1/entries/{id}/unarchive': { name: 'unarchive_entry', group: 'editing' },
  'put /v1/entries/{id}/presence': { name: 'update_entry_presence', group: 'editing' },
  'get /v1/discussions': { name: 'list_my_discussions', group: 'editing' },
  'get /v1/entries/{id}/discussions': { name: 'list_entry_discussions', group: 'editing' },
  'post /v1/entries/{id}/discussions': { name: 'start_entry_discussion', group: 'editing' },
  'patch /v1/entries/{id}/discussions/{thread}': {
    name: 'update_entry_discussion',
    group: 'editing',
  },
  'get /v1/entries/{id}/history': { name: 'list_entry_history', group: 'editing' },
  'get /v1/entries/{id}/references': { name: 'get_entry_references', group: 'editing' },
  'get /v1/archives': { name: 'list_archives', group: 'editing' },
  'get /v1/singletons/{model}': { name: 'get_singleton', group: 'editing' },

  'post /v1/query': { name: 'query_drafts', group: 'delivery', editorial: E },
  'post /v1/content/query': { name: 'query_content', group: 'delivery', editorial: E },
  'get /v1/content': { name: 'list_delivered_entries', group: 'delivery' },
  'get /v1/content/{id}': { name: 'get_delivered_entry', group: 'delivery' },
  'get /v1/content/singletons/{model}': { name: 'get_delivered_singleton', group: 'delivery' },
  'post /v1/content/resolve': { name: 'resolve_route', group: 'delivery' },
  'get /v1/content-version': { name: 'get_content_version', group: 'delivery' },

  'post /v1/releases': { name: 'stage_release', group: 'publication', editorial: E },
  'get /v1/releases': { name: 'list_releases', group: 'publication', editorial: E },
  'get /v1/releases/{id}': { name: 'get_release', group: 'publication', editorial: E },
  'get /v1/releases/{id}/review': {
    name: 'review_release',
    group: 'publication',
    editorial: E,
  },
  'post /v1/releases/{id}/publish': {
    name: 'publish_release',
    group: 'publication',
    editorial: E,
  },
  'post /v1/releases/{id}/unpublish': { name: 'unpublish_release', group: 'publication' },
  'post /v1/entries/{id}/publish': { name: 'publish_entry', group: 'publication' },
  'post /v1/entries/{id}/unpublish': { name: 'unpublish_entry', group: 'publication' },

  'post /v1/releases/{id}/approve': { name: 'approve_release', group: 'approval' },
  'get /v1/releases/{id}/approval': { name: 'get_release_approval', group: 'approval' },
  'delete /v1/releases/{id}/approval': { name: 'revoke_release_approval', group: 'approval' },

  'post /v1/releases/{id}/schedule': { name: 'schedule_release', group: 'automation' },
  'get /v1/releases/{id}/schedule': { name: 'get_release_schedule', group: 'automation' },
  'delete /v1/releases/{id}/schedule': { name: 'cancel_release_schedule', group: 'automation' },
  'get /v1/release-schedules': { name: 'list_release_schedules', group: 'automation' },
  'post /v1/releases/{id}/expiration': {
    name: 'schedule_release_expiration',
    group: 'automation',
  },
  'get /v1/releases/{id}/expiration': { name: 'get_release_expiration', group: 'automation' },
  'delete /v1/releases/{id}/expiration': {
    name: 'cancel_release_expiration',
    group: 'automation',
  },
  'get /v1/release-expirations': { name: 'list_release_expirations', group: 'automation' },

  'post /v1/preview-sessions': { name: 'create_preview', group: 'preview', editorial: E },
  'get /v1/preview-sessions': { name: 'list_previews', group: 'preview', editorial: E },
  'delete /v1/preview-sessions/{id}': { name: 'revoke_preview', group: 'preview', editorial: E },
  'post /v1/preview-exchanges': { name: 'exchange_preview_code', group: 'preview' },
  'get /v1/preview/context': { name: 'get_preview_context', group: 'preview', editorial: E },
  'get /v1/preview/content/{id}': {
    name: 'get_preview_content',
    group: 'preview',
    editorial: E,
  },
  'post /v1/preview/query': { name: 'query_preview', group: 'preview', editorial: E },
  'post /v1/preview/resolve': { name: 'resolve_preview_route', group: 'preview', editorial: E },
  'post /v1/preview/version': { name: 'get_preview_version', group: 'preview' },
  'get /v1/preview/assets/{id}/url': { name: 'get_preview_asset_url', group: 'preview' },
  'post /v1/preview-targets': { name: 'create_preview_target', group: 'preview' },
  'get /v1/preview-targets': { name: 'list_preview_targets', group: 'preview' },

  'post /v1/assets': { name: 'create_asset', group: 'assets' },
  'get /v1/assets': { name: 'list_assets', group: 'assets' },
  'get /v1/assets/{id}': { name: 'get_asset', group: 'assets' },
  'delete /v1/assets/{id}': { name: 'abandon_asset', group: 'assets' },
  'post /v1/assets/{id}/upload-url': { name: 'create_asset_upload_url', group: 'assets' },
  'post /v1/assets/{id}/finalize': { name: 'finalize_asset', group: 'assets' },
  'get /v1/assets/{id}/url': { name: 'get_asset_url', group: 'assets' },
  'get /v1/content/assets/{id}/url': { name: 'get_delivered_asset_url', group: 'assets' },
  'get /v1/assets/{id}/usage': { name: 'get_asset_usage', group: 'assets' },
  'get /v1/assets/{id}/duplicates': { name: 'get_asset_duplicates', group: 'assets' },
  'get /v1/asset-families': { name: 'list_asset_families', group: 'assets' },
  'get /v1/asset-families/{id}': { name: 'get_asset_family', group: 'assets' },
  'put /v1/asset-families/{id}': { name: 'update_asset_family', group: 'assets' },
  'post /v1/maintenance/assets': { name: 'cleanup_assets', group: 'assets' },

  'get /v1/me': { name: 'get_me', group: 'identity' },
  'get /v1/credentials': { name: 'list_credentials', group: 'identity' },
  'post /v1/credentials': { name: 'create_credential', group: 'identity' },
  'delete /v1/credentials/{id}': { name: 'revoke_credential', group: 'identity' },
  'put /v1/credentials/{id}/policy': { name: 'set_credential_policy', group: 'identity' },
  'post /v1/identities': { name: 'grant_identity', group: 'identity' },
  'get /v1/policy': { name: 'get_policy', group: 'identity' },
  'put /v1/policy': { name: 'update_policy', group: 'identity' },

  'get /v1/locales': { name: 'list_locales', group: 'localization' },
  'put /v1/locales/{id}': { name: 'set_locale', group: 'localization' },
  'put /v1/entries/{id}/locale': { name: 'set_entry_locale', group: 'localization' },

  'post /v1/environment/export': { name: 'export_environment', group: 'transfer' },
  'post /v1/environment/import': { name: 'import_environment', group: 'transfer' },

  'get /v1/webhooks': { name: 'list_webhooks', group: 'operations' },
  'post /v1/webhooks': { name: 'create_webhook', group: 'operations' },
  'delete /v1/webhooks/{id}': { name: 'disable_webhook', group: 'operations' },
  'get /v1/webhooks/{id}/deliveries': { name: 'list_webhook_deliveries', group: 'operations' },
  'post /v1/webhooks/{id}/retry': { name: 'retry_webhook', group: 'operations' },
  'get /v1/events': { name: 'list_events', group: 'operations' },
  'get /v1/audit': { name: 'list_audit', group: 'operations' },
  'get /v1/observability': { name: 'get_observability', group: 'operations' },
  'post /v1/maintenance/retention': { name: 'run_retention', group: 'operations' },
};

const TOOL_NAME = /^[a-z][a-z0-9_]{0,63}$/;
const seen = new Set<string>(mcpDiscoveryTools);
for (const [key, { name }] of Object.entries(mcpOperations)) {
  if (!TOOL_NAME.test(name)) throw Error(`Invalid MCP tool name ${name} for ${key}`);
  if (seen.has(name)) throw Error(`Duplicate MCP tool name ${name} for ${key}`);
  seen.add(name);
}

/** All static tool names: one per HTTP operation plus the MCP-only discovery tools. */
export const mcpToolNames: ReadonlySet<string> = seen;

export function mcpOperation(method: string, path: string): McpOperation {
  const operation = mcpOperations[`${method.toLowerCase()} ${path}`];
  if (!operation) throw Error(`No semantic MCP tool for ${method.toUpperCase()} ${path}`);
  return operation;
}
