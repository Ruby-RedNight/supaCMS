import { previewSession, sessionContext } from './preview.js';
import { canReadEntry,permitField } from './policies.js';
import type { Context } from 'hono';
import type { Sql } from './db.js';
import type { Principal } from './auth.js';
import { issueToken,secret } from './auth.js';
import { ApiError } from './errors.js';
import { id,integer,object } from './validation.js';
import { audit,one } from './content.js';
import { resolveSchema } from './structure.js';
import { createAsset,requireStorage,finalizeAsset,assetUrl,parseTransform,type StorageDriver } from './assets.js';
import { destination,seal,topics } from './webhooks.js';
import { publicationTime } from './scheduling.js';
import { scheduleExpiration,unpublishRelease } from './expiration.js';
type Row=Record<string,any>;
export type RouteKit={
  write(method:'POST'|'PUT',path:string,scope:string,summary:string,properties:Row,fn:(tx:Sql,b:Row,a:Principal,c:Context)=>Promise<unknown>,required?:string[],idempotent?:boolean):void;
  read(path:string,scope:string|undefined,summary:string,fn:(tx:Sql,c:Context,a?:Principal)=>Promise<unknown>):void;
  paths:Row;
};
const str={type:'string'},num={type:'integer',minimum:1},obj={type:'object',additionalProperties:true};
export function registerPlatform({write,read,paths}:RouteKit,storage?:StorageDriver){
  write('POST','/v1/components','schema:write','Register a pinned reusable component schema',{id:str,version:num,schema:obj},async(tx,b,a)=>{
    id(b.id);integer(b.version,'version');const schema=await resolveSchema(tx,b.schema);
    const current=(await tx.query('SELECT max(version) AS version FROM cms.components WHERE id=$1',[b.id])).rows[0]?.version??0;
    if(b.version!==current+1)throw new ApiError(409,'version_conflict','Component versions must be consecutive');
    await tx.query('INSERT INTO cms.components(id,version,schema) VALUES($1,$2,$3)',[b.id,b.version,JSON.stringify(schema)]);
    await audit(tx,a.id,'component.create',b.id,{version:b.version});return one(tx,'SELECT * FROM cms.components WHERE id=$1 AND version=$2',[b.id,b.version]);
  });
  read('/v1/components','content:read','Discover reusable component versions',async tx=>({items:(await tx.query('SELECT * FROM cms.components ORDER BY id,version')).rows}));
  read('/v1/entries/:id/references','content:read','Inspect draft outgoing and published incoming references',async(tx,c,actor)=>{
    const name=id(c.req.param('id'));await one(tx,'SELECT id FROM cms.entries WHERE id=$1',[name]);
    const result={outgoing:(await tx.query('SELECT r.path,r.target_id FROM cms.revision_references r JOIN cms.entries e ON e.id=r.entry_id AND e.draft_revision=r.revision WHERE e.id=$1',[name])).rows,
      incoming:(await tx.query('SELECT r.entry_id,r.path FROM cms.revision_references r JOIN cms.entries e ON e.id=r.entry_id AND e.published_revision=r.revision WHERE r.target_id=$1',[name])).rows};
    const outgoing=[],incoming=[];
    for(const row of result.outgoing){try{permitField(actor,row.path);}catch{continue;}const target=await one(tx,'SELECT * FROM cms.entries WHERE id=$1',[row.target_id]);if(await canReadEntry(tx,actor,target))outgoing.push(row);}
    for(const row of result.incoming){try{permitField(actor,row.path);}catch{continue;}if(await canReadEntry(tx,actor,await one(tx,'SELECT * FROM cms.entries WHERE id=$1',[row.entry_id])))incoming.push(row);}
    return {outgoing,incoming};
  });
  write('POST','/v1/credentials','admin','Issue a scoped agent credential; returned only once',{id:str,scopes:{type:'array',items:str},models:{type:['array','null'],items:str}},async(tx,b,a)=>{
    const token=await issueToken(tx,id(b.id),b.scopes,b.models??null);await audit(tx,a.id,'credential.create',b.id,{scopes:b.scopes,models:b.models??null});return {id:b.id,token,scopes:b.scopes,models:b.models??null};
  },['id','scopes'],false);
  write('POST','/v1/credentials/:id/revoke','admin','Revoke a management credential',{},async(tx,_b,a,c)=>{
    const name=id(c.req.param('id'));await one(tx,'SELECT id FROM cms.credentials WHERE id=$1',[name]);await tx.query('UPDATE cms.credentials SET revoked=true WHERE id=$1',[name]);await audit(tx,a.id,'credential.revoke',name);return {id:name,revoked:true};
  });
  read('/v1/policy','admin','Read publication approval policy',tx=>one(tx,'SELECT require_approval,version FROM cms.policy WHERE id=true'));
  write('PUT','/v1/policy','admin','Set the project-wide independent publication approval policy',{require_approval:{type:'boolean'},expected_version:num},async(tx,b,a)=>{
    if(typeof b.require_approval!=='boolean')throw new ApiError(422,'invalid_policy','require_approval must be boolean');integer(b.expected_version,'expected_version');
    const result=(await tx.query('UPDATE cms.policy SET require_approval=$1,version=version+1 WHERE id=true AND version=$2 RETURNING require_approval,version',[b.require_approval,b.expected_version])).rows[0];
    if(!result)throw new ApiError(409,'version_conflict','Policy changed');await audit(tx,a.id,'policy.update','publication',result);return result;
  });
  write('POST','/v1/releases/:id/approve','content:approve','Approve the exact immutable release independently of its authors',{},async(tx,_b,a,c)=>{
    const name=id(c.req.param('id')),r=await one(tx,'SELECT * FROM cms.releases WHERE id=$1 FOR UPDATE',[name]);
    const authored=(await tx.query('SELECT 1 FROM cms.release_entries e JOIN cms.revisions r ON r.entry_id=e.entry_id AND r.revision=e.revision WHERE e.release_id=$1 AND r.actor=$2 LIMIT 1',[name,a.id])).rows.length;
    if(r.actor===a.id||authored)throw new ApiError(403,'independent_approval_required','Release authors cannot approve their own work');
    if(r.state!=='staged')throw new ApiError(409,'already_published','Only staged releases can be approved');
    await tx.query('INSERT INTO cms.release_approvals(release_id,actor) VALUES($1,$2) ON CONFLICT(release_id) DO UPDATE SET actor=$2,revoked=false,approved_at=now()',[name,a.id]);
    await audit(tx,a.id,'release.approve',name);return one(tx,'SELECT * FROM cms.release_approvals WHERE release_id=$1',[name]);
  });
  write('POST','/v1/releases/:id/approval/revoke','content:approve','Revoke a release approval',{},async(tx,_b,a,c)=>{
    const name=id(c.req.param('id'));await one(tx,'SELECT id FROM cms.releases WHERE id=$1 FOR UPDATE',[name]);
    const approval=await one(tx,'SELECT * FROM cms.release_approvals WHERE release_id=$1',[name]);
    if(approval.actor!==a.id&&!a.scopes.includes('admin'))throw new ApiError(403,'forbidden','Only the approver or an admin can revoke');
    await tx.query('UPDATE cms.release_approvals SET revoked=true WHERE release_id=$1',[name]);await audit(tx,a.id,'release.approval.revoke',name);return one(tx,'SELECT * FROM cms.release_approvals WHERE release_id=$1',[name]);
  });
  read('/v1/releases/:id/approval','content:read','Inspect approval status', (tx,c)=>one(tx,'SELECT * FROM cms.release_approvals WHERE release_id=$1',[id(c.req.param('id'))]));
  write('POST','/v1/assets','asset:write','Reserve an immutable Supabase Storage asset',{id:str,mime_type:str,size:num,metadata:obj},(tx,b,a)=>createAsset(tx,b,a.id,storage),['id','mime_type','size']);
  read('/v1/assets','asset:read','List immutable asset versions and pending uploads',async(tx,c)=>{
    const after=c.req.query('after')?id(c.req.query('after')):'',limit=integer(Number(c.req.query('limit')??25),'limit',1,100);
    const rows=(await tx.query('SELECT * FROM cms.assets WHERE id>$1 ORDER BY id LIMIT $2',[after,limit+1])).rows;
    return {items:rows.slice(0,limit),next_cursor:rows.length>limit?rows[limit-1].id:null};
  });
  read('/v1/assets/:id','asset:read','Read asset metadata',(tx,c)=>one(tx,'SELECT * FROM cms.assets WHERE id=$1',[id(c.req.param('id'))]));
  write('POST','/v1/assets/:id/upload-url','asset:write','Create a non-overwriting signed Supabase upload URL',{},async(tx,_b,_a,c)=>{
    const asset=await one(tx,'SELECT * FROM cms.assets WHERE id=$1',[id(c.req.param('id'))]);
    if((await tx.query('SELECT 1 FROM cms.asset_cleanup WHERE asset_id=$1',[asset.id])).rows.length)throw new ApiError(409,'asset_abandoned','Upload has been abandoned');
    if(asset.state!=='pending')throw new ApiError(409,'asset_finalized','Create a new asset ID for another version');
    const driver=requireStorage(storage);if(driver.bucket!==asset.bucket)throw new ApiError(503,'storage_configuration','Bucket mismatch');
    return driver.upload(asset.path);
  },[],false);
  write('POST','/v1/assets/:id/finalize','asset:write','Verify uploaded size and MIME type, then freeze the asset',{},(tx,_b,a,c)=>finalizeAsset(tx,id(c.req.param('id')),a.id,storage));
  read('/v1/assets/:id/url','asset:read','Sign a short-lived asset URL with optional Supabase image transformation',(tx,c)=>assetUrl(tx,id(c.req.param('id')),storage,parseTransform(c.req.query())));
  read('/v1/content/assets/:id/url',undefined,'Sign an asset referenced by currently published content',async(tx,c)=>{
    const name=id(c.req.param('id'));await one(tx,'SELECT a.asset_id FROM cms.revision_assets a JOIN cms.entries e ON e.id=a.entry_id AND e.published_revision=a.revision WHERE a.asset_id=$1 LIMIT 1',[name]);
    return assetUrl(tx,name,storage,parseTransform(c.req.query()));
  });
  read('/v1/preview/assets/:id/url',undefined,'Sign an asset within an authorized preview revision set',async(tx,c)=>{
    const session=await previewSession(tx,c);
    const selected=(await sessionContext(tx,session)).manifest!,name=id(c.req.param('id'));
    const refs=(await tx.query('SELECT a.entry_id,a.revision,a.path,e.model_id,e.owner_actor FROM cms.revision_assets a JOIN cms.entries e ON e.id=a.entry_id WHERE a.asset_id=$1',[name])).rows;
    if(!refs.some(r=>Object.hasOwn(selected,r.entry_id)&&selected[r.entry_id]===r.revision&&(!session.models||session.models.includes(r.model_id))&&(!session.policy?.own_only||r.owner_actor===session.actor)&&(!session.policy?.read_fields||session.policy.read_fields.includes(r.path.slice(1).split("/")[0].replace(/~1/g,"/").replace(/~0/g,"~")))))throw new ApiError(404,'not_found','Asset is outside this preview');
    return assetUrl(tx,name,storage,parseTransform(c.req.query()));
  });
  paths['/v1/preview/assets/{id}/url'].get.security=[{previewToken:[]}];
  for(const path of ['/v1/assets/{id}/url','/v1/content/assets/{id}/url','/v1/preview/assets/{id}/url'])paths[path].get.parameters.push(
    {name:'width',in:'query',schema:{type:'integer',minimum:1,maximum:2500}}, {name:'height',in:'query',schema:{type:'integer',minimum:1,maximum:2500}}, {name:'resize',in:'query',schema:{enum:['cover','contain','fill']}});
  write('POST','/v1/webhooks','admin','Register a signed event subscription on an operator-allowlisted host',{id:str,url:str,topics:{type:'array',items:{enum:topics}}},async(tx,b,a)=>{
    id(b.id);const url=destination(b.url,(process.env.WEBHOOK_ALLOWED_HOSTS??'').split(','));
    if(!Array.isArray(b.topics)||!b.topics.length||b.topics.some((t:unknown)=>!topics.includes(t as string)))throw new ApiError(422,'invalid_topics','Choose supported event topics');
    const signingSecret=secret(),encrypted=seal(signingSecret,process.env.WEBHOOK_ENCRYPTION_KEY??'');
    await tx.query('INSERT INTO cms.webhooks(id,url,topics,secret_encrypted) VALUES($1,$2,$3,$4)',[b.id,url.href,b.topics,encrypted]);
    await audit(tx,a.id,'webhook.create',b.id);return {id:b.id,url:url.href,topics:b.topics,secret:signingSecret};
  },undefined,false);
  read('/v1/webhooks','admin','List webhook subscriptions without signing secrets',async(tx,c)=>{
    const after=c.req.query('after')?id(c.req.query('after')):'',limit=integer(Number(c.req.query('limit')??25),'limit',1,100);
    const rows=(await tx.query('SELECT id,url,topics,enabled,created_at FROM cms.webhooks WHERE id>$1 ORDER BY id LIMIT $2',[after,limit+1])).rows;
    return {items:rows.slice(0,limit),next_cursor:rows.length>limit?rows[limit-1].id:null};
  });
  write('POST','/v1/webhooks/:id/disable','admin','Stop future delivery attempts for a subscription',{},async(tx,_b,a,c)=>{
    const name=id(c.req.param('id'));await one(tx,'SELECT id FROM cms.webhooks WHERE id=$1',[name]);await tx.query('UPDATE cms.webhooks SET enabled=false WHERE id=$1',[name]);await audit(tx,a.id,'webhook.disable',name);return {id:name,enabled:false};
  });
  read('/v1/events','admin','Read durable publication events',async(tx,c)=>{
    const after=integer(Number(c.req.query('after')??0),'after',0),limit=integer(Number(c.req.query('limit')??25),'limit',1,100);
    const rows=(await tx.query('SELECT id::text,type,resource,detail,occurred_at FROM cms.events WHERE id>$1 ORDER BY id LIMIT $2',[after,limit+1])).rows;
    return {items:rows.slice(0,limit),next_cursor:rows.length>limit?rows[limit-1].id:null};
  });
  read('/v1/webhooks/:id/deliveries','admin','Inspect subscription delivery status and failures',async(tx,c)=>{
    const name=id(c.req.param('id')),limit=integer(Number(c.req.query('limit')??25),'limit',1,100),after=integer(Number(c.req.query('after')??0),'after',0);
    const rows=(await tx.query('SELECT id,event_id::text,webhook_id,state,attempts,last_status,last_error FROM cms.deliveries WHERE webhook_id=$1 AND event_id>$2 ORDER BY event_id LIMIT $3',[name,after,limit+1])).rows;
    return {items:rows.slice(0,limit),next_cursor:rows.length>limit?rows[limit-1].event_id:null};
  });
  for(const path of ['/v1/events','/v1/webhooks/{id}/deliveries']) paths[path].get.parameters.push({name:'after',in:'query',schema:{type:'integer',minimum:0}},{name:'limit',in:'query',schema:{type:'integer',minimum:1,maximum:100}});
  write('POST','/v1/webhooks/:id/retry','admin','Requeue failed deliveries for this subscription',{},async(tx,_b,a,c)=>{
    const name=id(c.req.param('id'));await one(tx,'SELECT id FROM cms.webhooks WHERE id=$1 AND enabled',[name]);
    const rows=(await tx.query("UPDATE cms.deliveries SET state='pending',attempts=0,next_attempt_at=now(),last_error=NULL,lease_token=NULL,lease_until=NULL WHERE webhook_id=$1 AND state='failed' RETURNING id",[name])).rows;
    await audit(tx,a.id,'webhook.retry',name);return {id:name,requeued:rows.length};
  });
  read('/v1/release-expirations','content:read','List expiration jobs and observable failures',async(tx,c,a)=>{
    const after=c.req.query('after')?id(c.req.query('after')):'',limit=integer(Number(c.req.query('limit')??25),'limit',1,100),status=c.req.query('status')??null;
    if(status&&!['scheduled','cancelled','unpublished','failed'].includes(status))throw new ApiError(422,'invalid_status','Unknown expiration status');
    const rows=(await tx.query(`SELECT s.* FROM cms.release_expirations s WHERE s.release_id>$1 AND ($2::text IS NULL OR s.status=$2)
      AND ($4::text[] IS NULL OR NOT EXISTS(SELECT 1 FROM cms.release_entries r JOIN cms.entries e ON e.id=r.entry_id WHERE r.release_id=s.release_id AND NOT(e.model_id=ANY($4)))) AND ($5::text IS NULL OR NOT EXISTS(SELECT 1 FROM cms.release_entries r JOIN cms.entries e ON e.id=r.entry_id WHERE r.release_id=s.release_id AND e.owner_actor IS DISTINCT FROM $5)) ORDER BY s.release_id LIMIT $3`,[after,status,limit+1,a?.models??null,a?.policy?.own_only&&!a.scopes.includes('admin')?a.id:null])).rows;
    return {items:rows.slice(0,limit),next_cursor:rows.length>limit?rows[limit-1].release_id:null};
  });
  for(const path of ['/v1/assets','/v1/webhooks','/v1/release-expirations']) paths[path].get.parameters.push({name:'after',in:'query',schema:{type:'string'}},{name:'limit',in:'query',schema:{type:'integer',minimum:1,maximum:100}});
  paths['/v1/release-expirations'].get.parameters.push({name:'status',in:'query',schema:{enum:['scheduled','cancelled','unpublished','failed']}});
  write('POST','/v1/releases/:id/unpublish','content:publish','Unpublish exact release revisions without removing newer content',{},(tx,_b,a,c)=>unpublishRelease(tx,id(c.req.param('id')),a.id));
  write('POST','/v1/releases/:id/expiration','content:publish','Schedule or reschedule automatic unpublishing',{scheduled_for:{type:'string',format:'date-time'},expected_version:{type:'integer',minimum:0}},(tx,b,a,c)=>scheduleExpiration(tx,id(c.req.param('id')),publicationTime(b.scheduled_for),b.expected_version,a.id));
  read('/v1/releases/:id/expiration','content:read','Read scheduled unpublishing status',(tx,c)=>one(tx,'SELECT * FROM cms.release_expirations WHERE release_id=$1',[id(c.req.param('id'))]));
  write('POST','/v1/releases/:id/expiration/cancel','content:publish','Cancel pending automatic unpublishing',{expected_version:num},async(tx,b,a,c)=>{
    const name=id(c.req.param('id'));integer(b.expected_version,'expected_version');await one(tx,'SELECT id FROM cms.releases WHERE id=$1 FOR UPDATE',[name]);
    const row=(await tx.query("UPDATE cms.release_expirations SET status='cancelled',version=version+1,completed_at=now(),updated_at=now() WHERE release_id=$1 AND version=$2 AND status='scheduled' RETURNING *",[name,b.expected_version])).rows[0];
    if(!row)throw new ApiError(409,'schedule_conflict','Expiration changed or is not pending');await audit(tx,a.id,'release.expiration.cancel',name);return row;
  });
}
