import { permitPatch } from './policies.js';
import { applyPatch } from './patch.js';
import { isDeepStrictEqual } from 'node:util';
import type { Sql } from './db.js';
import { ApiError } from './errors.js';
import { fields, id, integer, object, validateData } from './validation.js';
import { audit, manifest, one, revision, save } from './content.js';
import { validateLinks, validatePublicationLinks } from './structure.js';
import { verifyApproval } from './access.js';

type Row = Record<string, any>;
type Change = { action: 'entry.create' | 'entry.replace'; entry: string; model: string; model_version: number; expected_revision: number | null; before: unknown; data: Row };
export function batch(value: unknown): Row[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > 50) throw new ApiError(422, 'invalid_batch', 'A batch must contain 1–50 operations');
  const entries = new Set<string>();
  return value.map(item => {
    const operation = object(item), key = id(operation.entry);
    if (entries.has(key)) throw new ApiError(422, 'duplicate_entry', 'Only one operation per entry is allowed');
    entries.add(key); return operation;
  });
}
export async function propose(tx: Sql, name: string, input: unknown, actor: string) {
  const operations: Change[] = [];
  for (const item of batch(input)) {
    let data = item.action==='entry.patch'?{}:object(item.data);
    let model: string, before: unknown = null, expected: number | null = null;
    if (item.action === 'entry.create') {
      fields(item, ['action', 'entry', 'model', 'data']);
      model = id(item.model);
    } else if (item.action === 'entry.replace'||item.action==='entry.patch') {
      fields(item, item.action==='entry.patch'?['action','entry','expected_revision','operations']:['action', 'entry', 'expected_revision', 'data']);
      expected = integer(item.expected_revision, 'expected_revision');
      const source = await revision(tx, item.entry, expected);
      model = source.model_id; before = source.data;
      if(item.action==='entry.patch')permitPatch(await one(tx,'SELECT id,scopes,models,policy FROM cms.credentials WHERE id=$1',[actor]) as any,item.operations);
      if(item.action==='entry.patch')data=applyPatch(source.data,item.operations);
    } else throw new ApiError(422, 'invalid_action', 'Use entry.create or entry.replace');
    const current = await one(tx, 'SELECT current_version FROM cms.models WHERE id=$1', [model]);
    operations.push({ action: item.action==='entry.patch'?'entry.replace':item.action, entry: item.entry, model, model_version: current.current_version, expected_revision: expected, before, data });
  }
  await tx.query('INSERT INTO cms.changesets(id,operations,actor) VALUES ($1,$2,$3)', [name, JSON.stringify(operations), actor]);
  await audit(tx, actor, 'changeset.propose', name);
  return one(tx, 'SELECT * FROM cms.changesets WHERE id=$1', [name]);
}
export async function validateChanges(tx: Sql, changeset: Row) {
  const errors: Row[] = [];
  for (const [index, op] of (changeset.operations as Change[]).entries()) {
    const model = await one(tx, 'SELECT v.* FROM cms.models m JOIN cms.model_versions v ON v.model_id=m.id AND v.version=m.current_version WHERE m.id=$1', [op.model]);
    const current = (await tx.query('SELECT * FROM cms.entries WHERE id=$1', [op.entry])).rows[0];
    if (model.version !== op.model_version) errors.push({ index, entry: op.entry, code: 'schema_conflict', expected: op.model_version, actual: model.version });
    if (op.action === 'entry.create' ? !!current : current?.draft_revision !== op.expected_revision) errors.push({ index, entry: op.entry, code: 'revision_conflict', expected: op.expected_revision, actual: current?.draft_revision ?? null });
    try { validateData(model.schema, op.data); await validateLinks(tx,model.schema,op.data,new Map((changeset.operations as Change[]).filter(o=>o.action==='entry.create').map(o=>[o.entry,o.model]))); }
    catch (error) {
      if (!(error instanceof ApiError)) throw error;
      errors.push({ index, entry: op.entry, code: error.code, details: error.details });
    }
  }
  return { id: changeset.id, valid: errors.length === 0, errors };
}
export async function commitChanges(tx: Sql, name: string, actor: string) {
  const changeset = await one(tx, 'SELECT * FROM cms.changesets WHERE id=$1 FOR UPDATE', [name]);
  if (changeset.state === 'committed') return changeset.result;
  const operations = changeset.operations as Change[];
  // Deterministic lock ordering avoids deadlocks between overlapping batches.
  await tx.query('SELECT id FROM cms.entries WHERE id=ANY($1::text[]) ORDER BY id FOR UPDATE', [operations.map(o => o.entry)]);
  const report = await validateChanges(tx, changeset);
  if (!report.valid) throw new ApiError(report.errors.some(e => e.code.endsWith('conflict')) ? 409 : 422, 'changeset_invalid', 'Changeset validation failed; no entries were changed', report.errors);
  const entries: Row[] = [];
  for (const op of operations) if (op.action === 'entry.create') await tx.query('INSERT INTO cms.entries(id,model_id,draft_revision) VALUES ($1,$2,1)', [op.entry, op.model]);
  for (const op of operations) {
    const created = await save(tx, { id: op.entry, model_id: op.model, draft_revision: op.expected_revision ?? 0 }, op.data, actor);
    entries.push({ entry: op.entry, revision: created.revision, model_version: created.model_version });
    await audit(tx, actor, op.action, op.entry, { changeset: name, revision: created.revision });
  }
  const result = { id: name, state: 'committed', entries };
  await tx.query("UPDATE cms.changesets SET state='committed',result=$2 WHERE id=$1", [name, JSON.stringify(result)]);
  await audit(tx, actor, 'changeset.commit', name, result);
  return result;
}
export function diff(before: any, after: any, path = ''): Row[] {
  if (isDeepStrictEqual(before, after)) return [];
  const isObject = (v: any) => v !== null && typeof v === 'object' && !Array.isArray(v);
  if (isObject(before) && isObject(after)) {
    return [...new Set([...Object.keys(before), ...Object.keys(after)])].sort().flatMap(key => {
      const next = `${path}/${key.replace(/~/g, '~0').replace(/\//g, '~1')}`;
      if (!Object.hasOwn(before, key)) return [{ op: 'add', path: next, after: after[key] }];
      if (!Object.hasOwn(after, key)) return [{ op: 'remove', path: next, before: before[key] }];
      return diff(before[key], after[key], next);
    });
  }
  return [{ op: 'replace', path, before, after }];
}
export async function createRelease(tx: Sql, name: string, input: unknown, actor: string) {
  const entries = batch(input);
  for (const entry of entries) {
    fields(entry, ['entry', 'revision', 'expected_published_revision']);
    integer(entry.revision, 'revision');
    if (entry.expected_published_revision !== null) integer(entry.expected_published_revision, 'expected_published_revision');
    await revision(tx, entry.entry, entry.revision);
  }
  await tx.query('INSERT INTO cms.releases(id,baseline,actor) VALUES ($1,$2,$3)', [name, JSON.stringify(await manifest(tx)), actor]);
  for (const entry of entries) await tx.query('INSERT INTO cms.release_entries(release_id,entry_id,revision,expected_published_revision) VALUES($1,$2,$3,$4)', [name, entry.entry, entry.revision, entry.expected_published_revision]);
  await audit(tx, actor, 'release.stage', name);
  return getRelease(tx, name);
}
export async function getRelease(tx: Sql, name: string): Promise<Row & { entries: Row[] }> {
  const release = await one(tx, 'SELECT * FROM cms.releases WHERE id=$1', [name]);
  return { ...release, entries: (await tx.query('SELECT entry_id AS entry,revision,expected_published_revision FROM cms.release_entries WHERE release_id=$1 ORDER BY entry_id', [name])).rows };
}
export async function releaseManifest(tx: Sql, name: string) {
  const release = await getRelease(tx, name);
  return { ...release.baseline, ...Object.fromEntries(release.entries.map(e => [e.entry, e.revision])) };
}
/** Point-in-time preflight. Publication always repeats its checks under locks. */
export async function reviewRelease(tx: Sql, name: string) {
  const release = await getRelease(tx, name);
  const blockers: { code: string; message: string }[] = [];
  if (release.state === 'published') return { id: name, state: release.state, ready: false, blockers: [{ code: 'already_published', message: 'This release has already been published' }], checked_at: new Date().toISOString() };
  const check = async (fn: () => Promise<unknown>) => {
    try { await fn(); } catch (error) { if (!(error instanceof ApiError)) throw error; blockers.push({ code: error.code, message: error.message }); }
  };
  await check(() => verifyApproval(tx, name));
  const expired = (await tx.query("SELECT 1 FROM cms.release_expirations WHERE release_id=$1 AND status='scheduled' AND scheduled_for<=clock_timestamp()", [name])).rows.length;
  if (expired) blockers.push({ code: 'publication_window_expired', message: 'The publication window has expired' });
  const current = (await tx.query('SELECT id,published_revision FROM cms.entries WHERE id=ANY($1::text[])', [release.entries.map(e => e.entry)])).rows;
  const pointers = Object.fromEntries(current.map(e => [e.id, e.published_revision]));
  if (release.entries.some(e => pointers[e.entry] !== e.expected_published_revision)) blockers.push({ code: 'publication_conflict', message: 'One or more published revisions changed; stage a new release' });
  await check(() => validatePublicationLinks(tx, new Map(release.entries.map(e => [e.entry, e.revision])), false));
  return { id: name, state: release.state, ready: blockers.length === 0, blockers, checked_at: new Date().toISOString() };
}
export async function publishRelease(tx: Sql, name: string, actor: string) {
  const release = await one(tx, 'SELECT * FROM cms.releases WHERE id=$1 FOR UPDATE', [name]);
  if (release.state === 'published') return getRelease(tx, name);
  const expired = (await tx.query("SELECT 1 FROM cms.release_expirations WHERE release_id=$1 AND status='scheduled' AND scheduled_for<=clock_timestamp()",[name])).rows.length;
  if (expired) throw new ApiError(409,'publication_window_expired','The release expiration time has passed; no content was published');
  await verifyApproval(tx,name);
  const entries = (await tx.query('SELECT * FROM cms.release_entries WHERE release_id=$1 ORDER BY entry_id', [name])).rows;
  const current = (await tx.query('SELECT id,published_revision FROM cms.entries WHERE id=ANY($1::text[]) ORDER BY id FOR UPDATE', [entries.map(e => e.entry_id)])).rows;
  const pointers = Object.fromEntries(current.map(e => [e.id, e.published_revision]));
  const conflicts = entries.filter(e => pointers[e.entry_id] !== e.expected_published_revision).map(e => ({ entry: e.entry_id, expected: e.expected_published_revision, actual: pointers[e.entry_id] }));
  if (conflicts.length) throw new ApiError(409, 'publication_conflict', 'Release is stale; no entries were published', conflicts);
  await validatePublicationLinks(tx,new Map(entries.map(e=>[e.entry_id,e.revision])));
  for (const entry of entries) {
    await tx.query('UPDATE cms.entries SET published_revision=$2 WHERE id=$1', [entry.entry_id, entry.revision]);
    await audit(tx, actor, 'entry.publish', entry.entry_id, { release: name, revision: entry.revision });
  }
  await tx.query("UPDATE cms.releases SET state='published',published_at=now() WHERE id=$1", [name]);
  // An explicit early publication also resolves its pending scheduled job.
  await tx.query("UPDATE cms.release_schedules SET status='published',version=version+1,last_error=NULL,completed_at=now(),updated_at=now() WHERE release_id=$1 AND status='scheduled'", [name]);
  await audit(tx, actor, 'release.publish', name);
  return getRelease(tx, name);
}
