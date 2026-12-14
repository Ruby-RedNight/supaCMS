export type Schema = {
  'x-cms-path'?: boolean;
  'x-cms-link'?: boolean;
  'x-cms-ui'?: {
    widget?: string;
    region?: string;
    blocks?: { id: string; name: string; fields: string[]; required: string[] }[];
  };
  'x-cms-reference'?: string;
  'x-cms-asset'?: boolean;
  'x-cms-richtext'?: boolean;
  'x-cms-keyed'?: boolean;
  items?: Schema;
  oneOf?: Schema[];
  uniqueItems?: boolean;
  required?: string[];
  properties?: Record<string, Schema>;
  minItems?: number;
  maxItems?: number;
  const?: unknown;
  format?: string;
  multipleOf?: number;
  type?: string;
  title?: string;
  description?: string;
  enum?: unknown[];
  maxLength?: number;
  minLength?: number;
  minimum?: number;
  maximum?: number;
  default?: unknown;
};
export type Model = {
  id: string;
  title: string | null;
  kind: string;
  version: number;
  delivery: string;
  ui: { title_field?: string; field_order?: string[] };
  schema: { properties?: Record<string, Schema>; required?: string[] };
};
export type Data = Record<string, unknown>;
export type Item = {
  url?: string | null;
  id: string;
  model: string;
  revision: number;
  published_revision: number | null;
  status: string;
  data: Data;
  updated_at?: string;
  actor?: string;
  revision_created_at?: string;
};
export type Actor = {
  id: string;
  scopes: string[];
  policy?: { read_fields?: string[]; write_fields?: string[] };
};
export const statuses: Record<string, string> = {
  draft: 'Draft',
  published: 'Published',
  draft_changes: 'Unpublished changes',
  archived: 'Archived',
};
export const label = (key: string) => key.replace(/[_-]/g, ' ').replace(/^./, s => s.toUpperCase());
export function headline(m: Model, e: Item) {
  return String(e.data[m.ui.title_field || 'title'] || e.id || 'New entry');
}
export function text(value: unknown) {
  return value == null
    ? ''
    : typeof value === 'object'
      ? JSON.stringify(value, null, 2)
      : String(value);
}
export const errorText = (error: unknown) =>
  error instanceof Error ? error.message : 'Could not complete request';
