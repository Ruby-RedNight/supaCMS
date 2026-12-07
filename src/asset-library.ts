import type { NextKit } from './api-next.js';
import type { StorageDriver } from './assets.js';
import { requireStorage } from './assets.js';
import { one,audit } from './content.js';
import { id,integer } from './validation.js';
import { ApiError } from './errors.js';
export function registerAssetLibrary({read,write}:NextKit,storage?:StorageDriver){
 write('PUT','/v1/asset-families/:id','asset:write','Add immutable asset versions to a logical family',{asset:{type:'string'},expected_version:{type:'integer',minimum:0}},async(tx,b,a,c)=>{
  const name=id(c.req.param('id'));await one(tx,"SELECT id FROM cms.assets WHERE id=$1 AND state='ready'",[id(b.asset)]);const existing=(await tx.query('SELECT * FROM cms.asset_families WHERE id=$1 FOR UPDATE',[name])).rows[0];if((existing?.version??0)!==integer(b.expected_version,'expected_version',0))throw new ApiError(409,'version_conflict','Asset family changed');
  await tx.query('INSERT INTO cms.asset_families(id) VALUES($1) ON CONFLICT(id) DO UPDATE SET version=cms.asset_families.version+1',[name]);await tx.query('INSERT INTO cms.asset_family_members(family_id,asset_id) VALUES($1,$2)',[name,b.asset]);await audit(tx,a.id,'asset.family',name,{asset:b.asset});return one(tx,'SELECT * FROM cms.asset_families WHERE id=$1',[name]);
 });
 read('/v1/asset-families/:id','asset:read','Inspect a family without rewriting references to older asset versions',async(tx,c)=>{const name=id(c.req.param('id'));return {...await one(tx,'SELECT * FROM cms.asset_families WHERE id=$1',[name]),items:(await tx.query('SELECT a.* FROM cms.asset_family_members m JOIN cms.assets a ON a.id=m.asset_id WHERE m.family_id=$1 ORDER BY m.created_at,a.id LIMIT 100',[name])).rows};});
 read('/v1/assets/:id/usage','admin','Inspect all revision usages before replacing an asset',async(tx,c)=>({items:(await tx.query('SELECT a.entry_id,a.revision,a.path,(e.published_revision=a.revision) AS published,(e.draft_revision=a.revision) AS draft FROM cms.revision_assets a JOIN cms.entries e ON e.id=a.entry_id WHERE a.asset_id=$1 ORDER BY a.entry_id,a.revision LIMIT 100',[id(c.req.param('id'))])).rows}));
 read('/v1/assets/:id/duplicates','asset:read','Find duplicate candidates by verified storage ETag, MIME and size',async(tx,c)=>{const a=await one(tx,"SELECT * FROM cms.assets WHERE id=$1 AND state='ready'",[id(c.req.param('id'))]);return {exact:false,items:(await tx.query("SELECT id,mime_type,size,etag FROM cms.assets WHERE state='ready' AND id<>$1 AND etag=$2 AND size=$3 AND mime_type=$4 ORDER BY id LIMIT 100",[a.id,a.etag,a.size,a.mime_type])).rows};});
 write('POST','/v1/assets/:id/abandon','asset:write','Revoke pending upload access and queue delayed object cleanup',{},async(tx,_b,a,c)=>{
  const name=id(c.req.param('id')),asset=await one(tx,'SELECT * FROM cms.assets WHERE id=$1 FOR UPDATE',[name]);if(asset.state!=='pending')throw new ApiError(409,'asset_finalized','Ready assets are immutable');await tx.query('INSERT INTO cms.asset_cleanup(asset_id) VALUES($1) ON CONFLICT DO NOTHING',[name]);await audit(tx,a.id,'asset.abandon',name);return one(tx,'SELECT * FROM cms.asset_cleanup WHERE asset_id=$1',[name]);
 });
 write('POST','/v1/maintenance/assets','admin','Remove abandoned objects after signed upload capabilities expire',{},async(tx)=>{
  const driver=requireStorage(storage);if(!driver.remove)throw new ApiError(503,'storage_configuration','Storage removal is not configured');const rows=(await tx.query('SELECT c.asset_id,a.path,a.bucket FROM cms.asset_cleanup c JOIN cms.assets a ON a.id=c.asset_id WHERE c.completed_at IS NULL AND c.remove_after<=now() ORDER BY c.asset_id LIMIT 20 FOR UPDATE OF c SKIP LOCKED')).rows;
  for(const row of rows){if(row.bucket!==driver.bucket)throw new ApiError(503,'storage_configuration','Bucket mismatch');await driver.remove(row.path);await tx.query('UPDATE cms.asset_cleanup SET completed_at=now() WHERE asset_id=$1',[row.asset_id]);}return {removed:rows.map(r=>r.asset_id)};
 });
}
