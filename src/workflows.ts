import { planReview } from '../packages/client/src/visual-review.js';
import { isDeepStrictEqual } from 'node:util';
import type { Sql } from './db.js';
import { ApiError, requireValue } from './errors.js';
import { fields, id, integer, object, validateData } from './validation.js';
import { audit, currentDeliveryVersion, one, revision, save } from './content.js';
import { validateLinks, validatePublicationLinks } from './structure.js';
import { verifyApproval } from './access.js';
import { permitPatch } from './policies.js';
import { applyPatch } from './patch.js';

type Row = Record<string, any>;
type Change = {
  action: 'entry.create' | 'entry.replace';
  entry: string;
  model: string;
  model_version: number;
  expected_revision: number | null;
  before: unknown;
  data: Row;
};

export function batch(value: unknown): Row[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > 50) {
    throw new ApiError(422, 'invalid_batch', 'A batch must contain 1–50 operations');
  }
  const entries = new Set<string>();
  return value.map(item => {
    const operation = object(item);
    const key = id(operation.entry);
    if (entries.has(key)) {
      throw new ApiError(422, 'duplicate_entry', 'Only one operation per entry is allowed');
    }
    entries.add(key);
    return operation;
  });
}

export type WorkflowMeta = { title?: string | null; description?: string | null };

export async function propose(
  tx: Sql,
  name: string,
  input: unknown,
  actor: string,
  meta: WorkflowMeta = {},
) {
  const items = batch(input);
  const parsed: Array<{
    item: Row;
    action: 'entry.create' | 'entry.replace' | 'entry.patch';
    data: Row;
    model?: string;
    expected: number | null;
  }> = [];

  for (const item of items) {
    if (item.action === 'entry.create') {
      const data = object(item.data);
      fields(item, ['action', 'entry', 'model', 'data']);
      parsed.push({
        item,
        action: 'entry.create',
        data,
        model: id(item.model),
        expected: null,
      });
    } else if (item.action === 'entry.replace' || item.action === 'entry.patch') {
      const data = item.action === 'entry.patch' ? {} : object(item.data);
      fields(
        item,
        item.action === 'entry.patch'
          ? ['action', 'entry', 'expected_revision', 'operations']
          : ['action', 'entry', 'expected_revision', 'data'],
      );
      parsed.push({
        item,
        action: item.action,
        data,
        expected: integer(item.expected_revision, 'expected_revision'),
      });
    } else {
      throw new ApiError(422, 'invalid_action', 'Use entry.create or entry.replace');
    }
  }

  const hasPatch = parsed.some(p => p.action === 'entry.patch');
  const principal = hasPatch
    ? await one(tx, 'SELECT id,scopes,models,policy FROM cms.credentials WHERE id=$1', [actor])
    : null;

  const revEntries: string[] = [];
  const revNumbers: number[] = [];
  for (const p of parsed) {
    if (p.expected !== null) {
      revEntries.push(p.item.entry);
      revNumbers.push(p.expected);
    }
  }

  const sourceRevisions = new Map<string, Row>();
  if (revEntries.length > 0) {
    const revRows = (
      await tx.query(
        `SELECT r.entry_id, r.revision, r.model_id, r.model_version, r.data, r.actor, r.created_at
         FROM cms.revisions r
         JOIN unnest($1::text[], $2::integer[]) AS q(entry_id, revision)
           ON r.entry_id = q.entry_id AND r.revision = q.revision`,
        [revEntries, revNumbers],
      )
    ).rows;
    for (const row of revRows) {
      sourceRevisions.set(`${row.entry_id}:${row.revision}`, row);
    }
  }

  const resolved: Array<{
    action: 'entry.create' | 'entry.replace';
    entry: string;
    model: string;
    expected: number | null;
    before: unknown;
    data: Row;
  }> = [];

  for (const p of parsed) {
    let model = p.model;
    let before: unknown = null;
    let data = p.data;

    if (p.expected !== null) {
      const source = requireValue(sourceRevisions.get(`${p.item.entry}:${p.expected}`));
      model = source.model_id;
      before = source.data;
      if (p.action === 'entry.patch') {
        permitPatch(principal as any, p.item.operations);
        data = applyPatch(source.data, p.item.operations);
      }
    }

    resolved.push({
      action: p.action === 'entry.patch' ? 'entry.replace' : p.action,
      entry: p.item.entry,
      model: model!,
      expected: p.expected,
      before,
      data,
    });
  }

  const uniqueModels = [...new Set(resolved.map(r => r.model))];
  const modelVersions = new Map<string, number>();
  if (uniqueModels.length > 0) {
    const modelRows = (
      await tx.query<{ id: string; current_version: number }>(
        'SELECT id, current_version FROM cms.models WHERE id = ANY($1::text[])',
        [uniqueModels],
      )
    ).rows;
    for (const row of modelRows) {
      modelVersions.set(row.id, row.current_version);
    }
  }

  const operations: Change[] = resolved.map(r => ({
    action: r.action,
    entry: r.entry,
    model: r.model,
    model_version: requireValue(modelVersions.get(r.model)),
    expected_revision: r.expected,
    before: r.before,
    data: r.data,
  }));

  await tx.query(
    'INSERT INTO cms.changesets(id,title,description,operations,actor) VALUES ($1,$2,$3,$4,$5)',
    [name, meta.title ?? null, meta.description ?? null, JSON.stringify(operations), actor],
  );
  await audit(tx, actor, 'changeset.propose', name);
  return one(tx, 'SELECT * FROM cms.changesets WHERE id=$1', [name]);
}

export async function validateChanges(tx: Sql, changeset: Row) {
  const errors: Row[] = [];
  const operations = changeset.operations as Change[];
  const pendingCreates = new Map(
    operations.filter(o => o.action === 'entry.create').map(o => [o.entry, o.model]),
  );

  const uniqueModels = [...new Set(operations.map(o => o.model))];
  const uniqueEntries = [...new Set(operations.map(o => o.entry))];

  const modelsById = new Map<string, Row>();
  if (uniqueModels.length > 0) {
    const modelRows = (
      await tx.query(
        `SELECT v.*, m.kind
         FROM cms.models m
         JOIN cms.model_versions v ON v.model_id=m.id AND v.version=m.current_version
         WHERE m.id = ANY($1::text[])`,
        [uniqueModels],
      )
    ).rows;
    for (const row of modelRows) {
      modelsById.set(row.model_id, row);
    }
  }

  const singletonOwners = new Map<string, string>();
  const singletonRows = (
    await tx.query(
      `SELECT DISTINCT ON (e.model_id) e.model_id, e.id FROM cms.entries e
       JOIN cms.models m ON m.id=e.model_id
       WHERE m.kind='singleton' AND e.archived_at IS NULL AND e.model_id = ANY($1::text[])
       ORDER BY e.model_id, e.id`,
      [uniqueModels],
    )
  ).rows;
  for (const row of singletonRows) {
    singletonOwners.set(row.model_id, row.id);
  }

  const entriesById = new Map<string, Row>();
  if (uniqueEntries.length > 0) {
    const entryRows = (
      await tx.query('SELECT * FROM cms.entries WHERE id = ANY($1::text[])', [uniqueEntries])
    ).rows;
    for (const row of entryRows) {
      entriesById.set(row.id, row);
    }
  }

  for (const [index, op] of operations.entries()) {
    const model = requireValue(modelsById.get(op.model));
    const current = entriesById.get(op.entry);
    if (model.version !== op.model_version) {
      errors.push({
        index,
        entry: op.entry,
        code: 'schema_conflict',
        expected: op.model_version,
        actual: model.version,
      });
    }
    if (current?.archived_at) {
      errors.push({
        index,
        entry: op.entry,
        code: 'entry_archived',
      });
    }
    if (op.action === 'entry.create' && !current && model.kind === 'singleton') {
      const existing = singletonOwners.get(op.model);
      if (existing && existing !== op.entry) {
        errors.push({ index, entry: op.entry, code: 'singleton_exists', existing });
      } else {
        singletonOwners.set(op.model, op.entry);
      }
    }
    if (
      op.action === 'entry.create'
        ? Boolean(current)
        : current?.draft_revision !== op.expected_revision
    ) {
      errors.push({
        index,
        entry: op.entry,
        code: 'revision_conflict',
        expected: op.expected_revision,
        actual: current?.draft_revision ?? null,
      });
    }
    try {
      validateData(model.schema, op.data);
      await validateLinks(tx, model.schema, op.data, pendingCreates);
    } catch (error) {
      if (!(error instanceof ApiError)) {
        throw error;
      }
      errors.push({ index, entry: op.entry, code: error.code, details: error.details });
    }
  }

  return { id: changeset.id, valid: errors.length === 0, errors };
}

export async function commitChanges(tx: Sql, name: string, actor: string, accepted?: boolean[]) {
  const changeset = await one(tx, 'SELECT * FROM cms.changesets WHERE id=$1 FOR UPDATE', [name]);
  if (changeset.state === 'committed') {
    if (accepted !== undefined && !isDeepStrictEqual(accepted, changeset.result.accepted_edits))
      throw new ApiError(
        409,
        'changeset_closed',
        'This proposal was already committed with different decisions',
      );
    return changeset.result;
  }
  if (changeset.state === 'rejected') {
    throw new ApiError(409, 'changeset_rejected', 'This proposal was rejected; propose a new one');
  }
  let operations = changeset.operations as Change[];
  if (accepted !== undefined) {
    if (
      !Array.isArray(accepted) ||
      accepted.some(v => typeof v !== 'boolean') ||
      !accepted.some(Boolean)
    )
      throw new ApiError(
        422,
        'invalid_decisions',
        'Choose at least one edit or reject the proposal',
      );
    const { edits, selected } = planReview(operations, accepted);
    if (accepted.length !== edits.length)
      throw new ApiError(422, 'invalid_decisions', 'Decide every edit in review order');
    operations = selected;
  }
  // Deterministic lock ordering avoids deadlocks between overlapping batches.
  await tx.query('SELECT id FROM cms.entries WHERE id=ANY($1::text[]) ORDER BY id FOR UPDATE', [
    operations.map(o => o.entry),
  ]);
  await tx.query(
    "SELECT id FROM cms.models WHERE id=ANY($1::text[]) AND kind='singleton' ORDER BY id FOR UPDATE",
    [operations.filter(o => o.action === 'entry.create').map(o => o.model)],
  );
  const report = await validateChanges(tx, { ...changeset, operations });
  if (!report.valid) {
    const principal = (
      await tx.query('SELECT scopes,policy FROM cms.credentials WHERE id=$1', [actor])
    ).rows[0];
    const errors =
      principal?.policy?.read_fields && !principal.scopes.includes('admin')
        ? report.errors.map(e => ({ index: e.index, entry: e.entry, code: e.code }))
        : report.errors;
    if (report.errors.every(e => e.code === 'entry_archived')) {
      throw new ApiError(409, 'entry_archived', 'Restore the entry before editing', errors);
    }
    throw new ApiError(
      report.errors.some(
        e =>
          e.code.endsWith('conflict') ||
          e.code === 'entry_archived' ||
          e.code === 'singleton_exists',
      )
        ? 409
        : 422,
      'changeset_invalid',
      'Changeset validation failed; no entries were changed',
      errors,
    );
  }

  const entries: Row[] = [];
  for (const op of operations) {
    if (op.action === 'entry.create') {
      await tx.query('INSERT INTO cms.entries(id,model_id,draft_revision) VALUES ($1,$2,1)', [
        op.entry,
        op.model,
      ]);
    }
  }
  for (const op of operations) {
    const created = await save(
      tx,
      { id: op.entry, model_id: op.model, draft_revision: op.expected_revision ?? 0 },
      op.data,
      actor,
    );
    entries.push({
      entry: op.entry,
      revision: created.revision,
      model_version: created.model_version,
    });
    await audit(tx, actor, op.action, op.entry, { changeset: name, revision: created.revision });
  }

  const result = {
    id: name,
    state: 'committed',
    entries,
    ...(accepted && { accepted_edits: accepted }),
  };
  await tx.query("UPDATE cms.changesets SET state='committed',result=$2 WHERE id=$1", [
    name,
    JSON.stringify(result),
  ]);
  await audit(tx, actor, 'changeset.commit', name, result);
  return result;
}

export function diff(before: any, after: any, path = ''): Row[] {
  if (isDeepStrictEqual(before, after)) {
    return [];
  }
  const isObject = (v: any) => v !== null && typeof v === 'object' && !Array.isArray(v);
  if (isObject(before) && isObject(after)) {
    return [...new Set([...Object.keys(before), ...Object.keys(after)])].sort().flatMap(key => {
      const next = `${path}/${key.replace(/~/g, '~0').replace(/\//g, '~1')}`;
      if (!Object.hasOwn(before, key)) {
        return [{ op: 'add', path: next, after: after[key] }];
      }
      if (!Object.hasOwn(after, key)) {
        return [{ op: 'remove', path: next, before: before[key] }];
      }
      return diff(before[key], after[key], next);
    });
  }
  return [{ op: 'replace', path, before, after }];
}

export async function createRelease(
  tx: Sql,
  name: string,
  input: unknown,
  actor: string,
  meta: WorkflowMeta = {},
) {
  const entries = batch(input);
  for (const entry of entries) {
    fields(entry, ['entry', 'revision', 'expected_published_revision']);
    integer(entry.revision, 'revision');
    if (entry.expected_published_revision !== null) {
      integer(entry.expected_published_revision, 'expected_published_revision');
    }
    await revision(tx, entry.entry, entry.revision);
  }
  const baselineVersion = await currentDeliveryVersion(tx);
  await tx.query(
    'INSERT INTO cms.releases(id,title,description,baseline_version,actor) VALUES ($1,$2,$3,$4,$5)',
    [name, meta.title ?? null, meta.description ?? null, baselineVersion, actor],
  );
  for (const entry of entries) {
    await tx.query(
      'INSERT INTO cms.release_entries(release_id,entry_id,revision,expected_published_revision) VALUES($1,$2,$3,$4)',
      [name, entry.entry, entry.revision, entry.expected_published_revision],
    );
  }
  await audit(tx, actor, 'release.stage', name);
  return getRelease(tx, name);
}

export async function getRelease(tx: Sql, name: string): Promise<Row & { entries: Row[] }> {
  const release = await one(
    tx,
    'SELECT id,title,description,baseline_version::text AS baseline_version,state,actor,created_at,published_at FROM cms.releases WHERE id=$1',
    [name],
  );
  release.baseline_version = Number(release.baseline_version);
  const entries = (
    await tx.query(
      'SELECT entry_id AS entry,revision,expected_published_revision FROM cms.release_entries WHERE release_id=$1 ORDER BY entry_id',
      [name],
    )
  ).rows;
  return { ...release, entries };
}

export async function releaseContainsEntry(
  tx: Sql,
  releaseId: string,
  entryId: string,
): Promise<boolean> {
  const release = await one(tx, 'SELECT baseline_version FROM cms.releases WHERE id=$1', [
    releaseId,
  ]);
  const staged = await tx.query(
    'SELECT 1 FROM cms.release_entries WHERE release_id=$1 AND entry_id=$2 LIMIT 1',
    [releaseId, entryId],
  );
  if (staged.rows.length > 0) {
    return true;
  }
  const baseline = await tx.query(
    'SELECT 1 FROM cms.publication_history WHERE entry_id=$1 AND valid_from <= $2 AND (valid_to IS NULL OR valid_to > $2) LIMIT 1',
    [entryId, Number(release.baseline_version)],
  );
  return baseline.rows.length > 0;
}

async function publicationWindowExpired(tx: Sql, name: string) {
  // Expiration may run first and fail because the release is still staged.
  // Only cancellation or rescheduling removes the original deadline.
  const result = await tx.query(
    "SELECT 1 FROM cms.release_expirations WHERE release_id=$1 AND status<>'cancelled' AND scheduled_for<=clock_timestamp()",
    [name],
  );
  return result.rows.length > 0;
}

/** Point-in-time preflight. Publication always repeats its checks under locks. */
export async function reviewRelease(tx: Sql, name: string) {
  const release = await getRelease(tx, name);
  const blockers: { code: string; message: string }[] = [];
  if (release.state === 'published') {
    return {
      id: name,
      state: release.state,
      ready: false,
      blockers: [{ code: 'already_published', message: 'This release has already been published' }],
      checked_at: new Date().toISOString(),
    };
  }

  const check = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
    } catch (error) {
      if (!(error instanceof ApiError)) {
        throw error;
      }
      blockers.push({ code: error.code, message: error.message });
    }
  };

  await check(() => verifyApproval(tx, name, false));

  if (await publicationWindowExpired(tx, name)) {
    blockers.push({
      code: 'publication_window_expired',
      message: 'The publication window has expired',
    });
  }

  const current = (
    await tx.query('SELECT id,published_revision FROM cms.entries WHERE id=ANY($1::text[])', [
      release.entries.map(e => e.entry),
    ])
  ).rows;
  const pointers = Object.fromEntries(current.map(e => [e.id, e.published_revision]));
  if (release.entries.some(e => pointers[e.entry] !== e.expected_published_revision)) {
    blockers.push({
      code: 'publication_conflict',
      message: 'One or more published revisions changed; stage a new release',
    });
  }

  await check(() =>
    validatePublicationLinks(tx, new Map(release.entries.map(e => [e.entry, e.revision])), false),
  );

  return {
    id: name,
    state: release.state,
    ready: blockers.length === 0,
    blockers,
    checked_at: new Date().toISOString(),
  };
}

export async function publishRelease(tx: Sql, name: string, actor: string) {
  const release = await one(tx, 'SELECT * FROM cms.releases WHERE id=$1 FOR UPDATE', [name]);
  if (release.state === 'published') {
    return getRelease(tx, name);
  }
  if (await publicationWindowExpired(tx, name)) {
    throw new ApiError(
      409,
      'publication_window_expired',
      'The release expiration time has passed; no content was published',
    );
  }
  await verifyApproval(tx, name);

  const entries = (
    await tx.query('SELECT * FROM cms.release_entries WHERE release_id=$1 ORDER BY entry_id', [
      name,
    ])
  ).rows;
  const current = (
    await tx.query(
      'SELECT id,published_revision FROM cms.entries WHERE id=ANY($1::text[]) ORDER BY id FOR UPDATE',
      [entries.map(e => e.entry_id)],
    )
  ).rows;
  const pointers = Object.fromEntries(current.map(e => [e.id, e.published_revision]));
  const conflicts = entries
    .filter(e => pointers[e.entry_id] !== e.expected_published_revision)
    .map(e => ({
      entry: e.entry_id,
      expected: e.expected_published_revision,
      actual: pointers[e.entry_id],
    }));
  if (conflicts.length) {
    throw new ApiError(
      409,
      'publication_conflict',
      'Release is stale; no entries were published',
      conflicts,
    );
  }

  await validatePublicationLinks(tx, new Map(entries.map(e => [e.entry_id, e.revision])));
  for (const entry of entries) {
    await tx.query('UPDATE cms.entries SET published_revision=$2 WHERE id=$1', [
      entry.entry_id,
      entry.revision,
    ]);
    await audit(tx, actor, 'entry.publish', entry.entry_id, {
      release: name,
      revision: entry.revision,
    });
  }

  await tx.query("UPDATE cms.releases SET state='published',published_at=now() WHERE id=$1", [
    name,
  ]);
  // An explicit early publication also resolves its pending scheduled job.
  await tx.query(
    "UPDATE cms.release_schedules SET status='published',version=version+1,last_error=NULL,completed_at=now(),updated_at=now() WHERE release_id=$1 AND status='scheduled'",
    [name],
  );
  await audit(tx, actor, 'release.publish', name);
  return getRelease(tx, name);
}
