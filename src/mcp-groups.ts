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
  proposals: 'Discover agent context, propose, inspect, validate and commit changesets.',
  transfer: 'Export and import environment bundles.',
  operations: 'Inspect audit and observability, maintain data, and manage webhook delivery.',
  localization: 'Inspect and configure locales and assign entry localization.',
  delivery: 'Query and resolve published or authorized content.',
  editing: 'Create, inspect, patch, restore, archive and link draft entries.',
} as const;

export type McpGroup = keyof typeof mcpGroups;

export function mcpGroup(path: string): McpGroup {
  if (/models|components|migrations/.test(path)) return 'modeling';
  if (/assets|asset-families/.test(path)) return 'assets';
  if (/credentials|identities|policy|\/me$/.test(path)) return 'identity';
  if (/preview/.test(path)) return 'preview';
  if (/approval|approve/.test(path)) return 'approval';
  if (/schedule|expiration/.test(path)) return 'automation';
  if (/releases|publish/.test(path)) return 'publication';
  if (/changesets|agent\/context/.test(path)) return 'proposals';
  if (/environment/.test(path)) return 'transfer';
  if (/maintenance|observability|audit|webhooks|events/.test(path)) return 'operations';
  if (/locales|\/locale$/.test(path)) return 'localization';
  if (/content|query/.test(path)) return 'delivery';
  if (/entries|archives/.test(path)) return 'editing';
  throw Error(`Unclassified MCP path ${path}`);
}
