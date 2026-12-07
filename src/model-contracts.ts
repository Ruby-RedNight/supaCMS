import openapiTS,{astToString} from 'openapi-typescript';
import type { NextKit } from './api-next.js';
import { one } from './content.js';
import { id } from './validation.js';
export async function modelTypes(models:{model_id:string;schema:Record<string,any>}[]){
 const spec:any={openapi:'3.1.0',info:{title:'supaCMS content',version:'1'},paths:{},components:{schemas:Object.fromEntries(models.map(m=>[m.model_id,m.schema]))}};
 return astToString(await openapiTS(spec));
}
export function registerModelContracts({read}:NextKit){
 read('/v1/models/types','content:read','Generate TypeScript from the current allowed model schemas',async(tx,_c,a)=>{
  const models=(await tx.query('SELECT v.model_id,v.schema FROM cms.models m JOIN cms.model_versions v ON v.model_id=m.id AND v.version=m.current_version WHERE $1::text[] IS NULL OR m.id=ANY($1) ORDER BY m.id',[a?.models??null])).rows;return {language:'typescript',source:await modelTypes(models as any)};
 });
 read('/v1/models/:id/contract','content:read','Discover a model-specific entry creation schema for agents',async(tx,c)=>{
  const model=await one(tx,'SELECT v.* FROM cms.models m JOIN cms.model_versions v ON v.model_id=m.id AND v.version=m.current_version WHERE m.id=$1',[id(c.req.param('id'))]);return {model:model.model_id,version:model.version,input_schema:{type:'object',additionalProperties:false,properties:{id:{type:'string'},model:{const:model.model_id},data:model.schema},required:['id','model','data']}};
 });
}
