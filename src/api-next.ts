import { previewSession, sessionContext, previewMetadata } from './preview.js';
import type { Context } from 'hono';
import type { Sql } from './db.js';
import type { Principal } from './auth.js';
import { issueToken } from './auth.js';
import { ApiError } from './errors.js';
import { one,audit,save } from './content.js';
import { id,integer,object,fields } from './validation.js';
import { applyPatch } from './patch.js';
import { queryContent,resolveRoute,type ReadContext } from './query.js';
import { validatePolicy,redactResult,permitPatch } from './policies.js';
import type { RouteKit } from './platform-routes.js';
export type NextKit=RouteKit&{query(path:string,scope:string|undefined,summary:string,properties:Record<string,any>,fn:(tx:Sql,b:Record<string,any>,c:Context,actor?:Principal)=>Promise<unknown>):void};
export async function previewContext(tx:Sql,c:Context):Promise<ReadContext>{
 return sessionContext(tx, await previewSession(tx, c));
}
const str={type:'string'},num={type:'integer',minimum:1},obj={type:'object',additionalProperties:true};
export const patchSchema={type:'array',minItems:1,maxItems:100,items:{type:'object',additionalProperties:false,required:['op','path'],properties:{op:{enum:['test','set','unset','insert','move']},path:str,value:{},key:str,before:str,after:str}}};
export function registerNext({read,write,query,paths}:NextKit){
 const properties={model:str,where:obj,search:str,select:{type:'array',items:str},order:{type:'array',items:{type:'object',properties:{path:str,direction:{enum:['asc','desc']}},required:['path','direction'],additionalProperties:false}},limit:{type:'integer',minimum:1,maximum:100},after:str,expand:{type:'integer',minimum:0,maximum:3},include:{type:'array',items:str},locale:str,fallback:{type:'boolean'}};
 for(const path of ['/v1/content/query','/v1/query','/v1/preview/query']){
  query(path,path==='/v1/query'?'content:read':undefined,'Query content with filters, search, projections and bounded references',properties,async(tx,b,c,a)=>{ if(!path.includes('/preview/')) return queryContent(tx,b,{actor:a}); const session=await previewSession(tx,c); return {...await queryContent(tx,b,await sessionContext(tx,session)),preview:previewMetadata(session)}; });
  paths[path].post.requestBody.content['application/json'].schema.required=['model'];
  if(path.includes('/preview/'))paths[path].post.security=[{previewToken:[]}];
 }
 for(const path of ['/v1/content/resolve','/v1/preview/resolve']){
  query(path,undefined,'Resolve a site path to a visible entry or a redirect',{path:str},async(tx,b,c)=>{ if(!path.includes('/preview/')) return resolveRoute(tx,b.path,{}); const session=await previewSession(tx,c); return {...await resolveRoute(tx,b.path,await sessionContext(tx,session)),preview:previewMetadata(session)}; });
  if(path.includes('/preview/'))paths[path].post.security=[{previewToken:[]}];
 }
 write('POST','/v1/entries/:id/patch','content:write','Apply atomic field and stable-key block edits',{expected_revision:num,operations:patchSchema},async(tx,b,a,c)=>{
  permitPatch(a,b.operations);
  const entry=await one(tx,'SELECT * FROM cms.entries WHERE id=$1 FOR UPDATE',[id(c.req.param('id'))]);if(entry.draft_revision!==integer(b.expected_revision,'expected_revision'))throw new ApiError(409,'revision_conflict','Draft changed');
  const previous=await one(tx,'SELECT data FROM cms.revisions WHERE entry_id=$1 AND revision=$2',[entry.id,entry.draft_revision]);const result=await save(tx,entry,applyPatch(previous.data,b.operations),a.id);await audit(tx,a.id,'entry.patch',entry.id,{revision:result.revision});return result;
 });
 write('POST','/v1/identities','admin','Grant CMS access to an existing Supabase Auth subject',{id:str,subject:{type:'string',format:'uuid'},scopes:{type:'array',items:str},models:{type:['array','null'],items:str},policy:obj},async(tx,b,a)=>{
  id(b.id);if(typeof b.subject!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(b.subject))throw new ApiError(422,'invalid_subject','Use a Supabase Auth user UUID');
  await issueToken(tx,b.id,b.scopes,b.models??null);const policy=validatePolicy(b.policy??{});await tx.query('UPDATE cms.credentials SET subject=$2,policy=$3 WHERE id=$1',[b.id,b.subject,JSON.stringify(policy)]);await audit(tx,a.id,'identity.grant',b.id);return {id:b.id,subject:b.subject,scopes:b.scopes,models:b.models??null,policy};
 },['id','subject','scopes']);
 write('PUT','/v1/credentials/:id/policy','admin','Set record ownership and field grants',{policy:obj},async(tx,b,a,c)=>{
  const name=id(c.req.param('id')),policy=validatePolicy(b.policy);await one(tx,'SELECT id FROM cms.credentials WHERE id=$1',[name]);await tx.query('UPDATE cms.credentials SET policy=$2 WHERE id=$1',[name,JSON.stringify(policy)]);await audit(tx,a.id,'credential.policy',name);return {id:name,policy};
 });
}
