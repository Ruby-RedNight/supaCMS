import type { Principal } from './auth.js';
import { readableSchema, redactModelUi } from './policies.js';

type Row = Record<string, any>;

export type EntryStatus = 'draft' | 'published' | 'draft_changes' | 'archived';
export type EntryView = 'management' | 'preview' | 'delivery';
export type DeliveryLevel = 'public' | 'authenticated' | 'private';
export const DELIVERY_LEVELS: readonly DeliveryLevel[] = ['public', 'authenticated', 'private'];
export const MODEL_KINDS = ['collection', 'singleton'] as const;

export function entryStatus(entry: Row): EntryStatus {
  if (entry.archived_at) {
    return 'archived';
  }
  if (entry.published_revision === null || entry.published_revision === undefined) {
    return 'draft';
  }
  return entry.published_revision === entry.draft_revision ? 'published' : 'draft_changes';
}

// Delivery and preview use the served revision's time so draft saves don't change their ETag.
export function toEntry(revision: Row, entry: Row, url: string | null, view: EntryView): Row {
  const base: Row = {
    id: revision.entry_id,
    model: revision.model_id,
    model_version: revision.model_version,
    revision: revision.revision,
  };
  if (view !== 'delivery') {
    base.draft_revision = entry.draft_revision;
    base.published_revision = entry.published_revision ?? null;
  }
  return {
    ...base,
    status: view === 'delivery' ? 'published' : entryStatus(entry),
    locale: entry.locale ?? 'und',
    translation_key: entry.translation_key ?? null,
    url,
    data: revision.data,
    created_at: entry.created_at,
    updated_at: view === 'management' ? entry.updated_at : revision.created_at,
    published_at: entry.published_at ?? null,
    ...(view === 'management' ? { actor: revision.actor } : {}),
    source: { entry: revision.entry_id, revision: revision.revision, field_base: '/data' },
  };
}

export function toModel(model: Row, version: Row, actor?: Principal): Row {
  return {
    id: model.id,
    kind: model.kind,
    title: model.title ?? null,
    description: model.description ?? null,
    delivery: model.delivery,
    ui: redactModelUi(actor, model.ui ?? {}),
    version: version.version,
    schema: readableSchema(actor, version.schema),
    created_at: model.created_at,
    updated_at: model.updated_at,
  };
}

export const CURRENT_MODELS_SQL = `SELECT m.id,m.kind,m.title,m.description,m.delivery,m.ui,m.created_at,m.updated_at,
  v.version,v.schema
  FROM cms.models m JOIN cms.model_versions v ON v.model_id=m.id AND v.version=m.current_version`;
