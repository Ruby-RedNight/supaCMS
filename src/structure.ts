import { validateLink,routePath,linkSchema } from './links.js';
import { validatePortableText,portableTextSchema } from './richtext.js';
import type { Sql } from './db.js';
import { ApiError } from './errors.js';
import { compileSchema, id, integer, object } from './validation.js';

type Row = Record<string, any>;
const schemaKeys = ['items','additionalProperties','not','if','then','else','contains'];
const schemaArrays = ['allOf','anyOf','oneOf','prefixItems'];
export async function resolveSchema(tx: Sql, input: unknown): Promise<Row> {
  let nodes = 0;
  const expand = async (raw: any, root: Row, chain: string[], depth: number): Promise<any> => {
    if (++nodes > 2000 || depth > 24) throw new ApiError(422, 'invalid_schema', 'Expanded schema is too complex');
    if (typeof raw === 'boolean') return raw;
    let s = structuredClone(object(raw));
    if (s['x-cms-richtext'] && Object.keys(s).length===1) s=structuredClone(portableTextSchema);
    if (s['x-cms-link'] && Object.keys(s).length===1) s={...structuredClone(linkSchema),'x-cms-link':s['x-cms-link']};
    if (s['x-cms-path'] && s.type!=='string') throw new ApiError(422,'invalid_schema','Route fields must be strings');
    if (s['x-cms-component']) {
      if (Object.keys(s).length !== 1) throw new ApiError(422, 'invalid_component', 'A component placeholder cannot contain other schema keywords');
      const component = object(s['x-cms-component']);
      const name = id(component.id), version = integer(component.version, 'component version');
      const key = `${name}@${version}`;
      if (chain.includes(key)) throw new ApiError(422, 'invalid_component', 'Recursive components are not supported');
      const row = (await tx.query('SELECT schema FROM cms.components WHERE id=$1 AND version=$2', [name, version])).rows[0];
      if (!row) throw new ApiError(422, 'missing_component', `Component ${key} does not exist`);
      return expand(row.schema, row.schema, [...chain, key], depth + 1);
    }
    if (s.$ref) {
      if (typeof s.$ref !== 'string' || !s.$ref.startsWith('#/$defs/')) throw new ApiError(422, 'invalid_schema', 'Only local definitions are allowed');
      const key = `ref:${s.$ref}`;
      if (chain.includes(key)) throw new ApiError(422, 'invalid_schema', 'Recursive references are not supported');
      const target = s.$ref.slice(2).split('/').reduce((v: any, k: string) => v?.[k.replace(/~1/g,'/').replace(/~0/g,'~')], root);
      if (!target) throw new ApiError(422, 'invalid_schema', 'Missing local definition');
      const resolved = await expand(target, root, [...chain, key], depth + 1);
      delete s.$ref;
      const sibling = Object.keys(s).filter(k => k !== '$defs');
      if (!sibling.length) return resolved;
      return { allOf: [resolved, await expand(s, root, chain, depth + 1)] };
    }
    if (s['x-cms-reference'] !== undefined) {
      id(s['x-cms-reference']);
      if (s.type !== 'string') throw new ApiError(422, 'invalid_schema', 'Reference fields must have type string');
    }
    if (s['x-cms-asset'] !== undefined && (s['x-cms-asset'] !== true || s.type !== 'string')) throw new ApiError(422, 'invalid_schema', 'Asset fields must have type string and x-cms-asset:true');
    delete s.$defs;
    for (const mapKey of ['properties','dependentSchemas']) if (s[mapKey]) {
      for (const [k, v] of Object.entries(s[mapKey])) s[mapKey][k] = await expand(v, root, chain, depth + 1);
    }
    for (const key of schemaKeys) if (s[key] !== undefined) s[key] = await expand(s[key], root, chain, depth + 1);
    for (const key of schemaArrays) if (s[key]) s[key] = await Promise.all(s[key].map((v: any) => expand(v, root, chain, depth + 1)));
    return s;
  };
  const root = object(input);
  const result = await expand(root, root, [], 0);
  compileSchema(result);
  return result;
}

export type Link = { path: string; target: string; model?: string; asset: boolean; kind?:string; fragment?:string; route?:boolean; models?:string[] };
export function collectLinks(schema: Row, data: unknown): Link[] {
  const links: Link[] = [];
  const walk = (s: any, value: any, path: string) => {
    if (!s || typeof s !== 'object' || value === undefined) return;
    if(s['x-cms-path']) links.push({path,target:routePath(value),asset:false,route:true});
    if(s['x-cms-richtext']) validatePortableText(value);
    if(s['x-cms-keyed']) { if(!Array.isArray(value)||value.some(v=>!v||typeof v!=='object'||typeof v._key!=='string')||new Set(value.map(v=>v._key)).size!==value.length)throw new ApiError(422,'invalid_block_keys','Keyed arrays require a unique _key for every item'); value.forEach(v=>id(v._key)); }
    if(s['x-cms-link']) { const link=validateLink(value);if(link.kind==='internal'){const models=s['x-cms-link']===true?undefined:s['x-cms-link'].models;if(models!==undefined&&(!Array.isArray(models)||!models.length||models.some((m:unknown)=>typeof m!=='string')))throw new ApiError(422,'invalid_schema','Link models must be an array of model IDs');links.push({path,target:link.entry,asset:false,kind:'link',fragment:link.fragment,models});} }
    if (s['x-cms-reference']) links.push({ path, target: id(value), model: s['x-cms-reference'], asset: false });
    if (s['x-cms-asset']) links.push({ path, target: id(value), asset: true });
    if (Array.isArray(value)) value.forEach((v, i) => walk(s.prefixItems?.[i] ?? s.items, v, `${path}/${i}`));
    else if (value && typeof value === 'object') for (const [k,v] of Object.entries(value)) walk(s.properties?.[k] ?? s.additionalProperties, v, `${path}/${k.replace(/~/g,'~0').replace(/\//g,'~1')}`);
    const matches = (variant: any) => compileSchema({ type: 'object', properties: { v: variant }, required: ['v'] }, true)({ v: value });
    if (s.if !== undefined) walk(matches(s.if) ? s.then : s.else, value, path);
    if (value && typeof value === 'object' && !Array.isArray(value)) for (const [key, variant] of Object.entries(s.dependentSchemas ?? {})) if (Object.hasOwn(value,key)) walk(variant,value,path);
    if (Array.isArray(value) && s.contains) value.forEach((v,i) => { if (compileSchema({type:'object',properties:{v:s.contains},required:['v']}, true)({v})) walk(s.contains,v,`${path}/${i}`); });
    for (const variant of [...(s.allOf ?? []), ...(s.anyOf ?? []), ...(s.oneOf ?? [])]) {
      const wrapper = { type: 'object', properties: { v: variant }, required: ['v'] };
      if (compileSchema(wrapper, true)({ v: value })) walk(variant, value, path);
    }
  };
  walk(schema, data, '');
  const unique = new Map<string,Link>();
  for (const link of links) {
    const key = `${link.route?'route':link.asset}:${link.path}`, existing = unique.get(key);
    if (existing && existing.model !== link.model) throw new ApiError(422,'ambiguous_reference','A field cannot reference different models in matching schema branches',{path:link.path});
    unique.set(key,link);
  }
  return [...unique.values()];
}
export async function validateLinks(tx: Sql, schema: Row, data: unknown, proposed = new Map<string,string>()) {
  const links = collectLinks(schema, data);
  if(links.filter(l=>l.route).length>1)throw new ApiError(422,'multiple_routes','Each revision may declare only one route');
  for (const link of links) {
    if(link.route)continue;
    if (link.asset) {
      const result = (await tx.query("SELECT id FROM cms.assets WHERE id=$1 AND state='ready'", [link.target])).rows[0];
      if (!result) throw new ApiError(422, 'invalid_asset', 'Asset must exist and be finalized', { path: link.path, asset: link.target });
    } else {
      const row = (await tx.query('SELECT model_id,archived_at FROM cms.entries WHERE id=$1', [link.target])).rows[0];
      const targetModel=row?.model_id??proposed.get(link.target);
      if (!targetModel || row?.archived_at || link.model && targetModel!==link.model || link.models && !link.models.includes(targetModel)) throw new ApiError(422, 'invalid_reference', 'Reference is missing or has the wrong model', { path: link.path, target: link.target, model: link.model });
    }
  }
  return links;
}
export async function storeLinks(tx: Sql, entry: string, revision: number, links: Link[]) {
  for (const link of links) {
    if(link.route)await tx.query('INSERT INTO cms.revision_routes(entry_id,revision,path) VALUES($1,$2,$3)',[entry,revision,link.target]);
    else if(link.asset)await tx.query('INSERT INTO cms.revision_assets(entry_id,revision,path,asset_id) VALUES($1,$2,$3,$4)',[entry,revision,link.path,link.target]);
    else await tx.query('INSERT INTO cms.revision_references(entry_id,revision,path,target_id,kind,fragment) VALUES($1,$2,$3,$4,$5,$6)',[entry,revision,link.path,link.target,link.kind??'reference',link.fragment??null]);
  }
}
export async function validatePublicationLinks(tx: Sql, selected: Map<string,number>, recordRedirects = true) {
  const desired=new Set<string>(),ids=[...selected.keys()];
  for (const [entry, rev] of selected) {
    const item=(await tx.query('SELECT archived_at FROM cms.entries WHERE id=$1',[entry])).rows[0];
    if(item?.archived_at)throw new ApiError(409,'entry_archived','Restore an archived entry before publishing');
    const route=(await tx.query('SELECT path FROM cms.revision_routes WHERE entry_id=$1 AND revision=$2',[entry,rev])).rows[0];
    if(route){
      if(desired.has(route.path))throw new ApiError(409,'route_conflict','Two release entries claim the same URL');desired.add(route.path);
      const collision=(await tx.query('SELECT e.id FROM cms.entries e JOIN cms.revision_routes r ON r.entry_id=e.id AND r.revision=e.published_revision WHERE r.path=$1 AND NOT(e.id=ANY($2::text[]))',[route.path,ids])).rows[0];
      if(collision)throw new ApiError(409,'route_conflict','Another published entry owns this URL');
    }
    const old=(await tx.query('SELECT r.path FROM cms.entries e JOIN cms.revision_routes r ON r.entry_id=e.id AND r.revision=e.published_revision WHERE e.id=$1',[entry])).rows[0];
    if(recordRedirects && old && route && old.path!==route.path)await tx.query('INSERT INTO cms.redirects(path,target_id) VALUES($1,$2) ON CONFLICT(path) DO UPDATE SET target_id=$2',[old.path,entry]);
    const refs = (await tx.query('SELECT r.path,r.target_id,e.published_revision FROM cms.revision_references r JOIN cms.entries e ON e.id=r.target_id WHERE r.entry_id=$1 AND r.revision=$2', [entry,rev])).rows;
    for (const target of refs) if (!selected.has(target.target_id) && target.published_revision === null) throw new ApiError(422, 'unpublished_reference', 'Publish the referenced entry in this release or publish it first', { entry, path: target.path, target: target.target_id });
  }
}
