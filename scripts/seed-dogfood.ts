import {readFile,writeFile} from 'node:fs/promises';
import {SupaCMS} from '../src/sdk.js';
import {randomUUID} from 'node:crypto';
process.loadEnvFile('.dogfood.env');
const token=(await readFile('.dogfood-admin','utf8')).trim(),cms=new SupaCMS('http://127.0.0.1:4310',token);
const write=(path:string,body:any)=>cms.raw('post',path,{body,idempotencyKey:randomUUID()});
const seeds=[JSON.parse(await readFile(new URL('../fixtures/fieldnotes.json',import.meta.url),'utf8')),JSON.parse(await readFile(new URL('../../supacms-site/content/editorial-seed.json',import.meta.url),'utf8'))];
const current=(await cms.raw('get','/v1/models')).items;
for(const seed of seeds){if(seed.component){const components=(await cms.raw('get','/v1/components')).items;if(!components.some((c:any)=>c.id===seed.component.id))await write('/v1/components',seed.component);}for(const model of seed.models)if(!current.some((m:any)=>m.model_id===model.id))await write('/v1/models',model);}
if(!current.some((m:any)=>m.model_id==='playground-page'))await write('/v1/models',{id:'playground-page',schema:{type:'object',additionalProperties:false,properties:{title:{type:'string',minLength:1},body:{type:'string'},route:{type:'string','x-cms-path':true},related:{'x-cms-link':{models:['playground-page']}}},required:['title']}});
// Stage all missing content together so forward references are checked atomically.
const operations=[];for(const seed of seeds)for(const entry of seed.entries){try{await cms.raw('get','/v1/entries/{id}',{path:{id:entry.id}});}catch(e:any){if(e.status!==404)throw e;operations.push({action:'entry.create',entry:entry.id,model:entry.model,data:entry.data});}}
if(operations.length){const name='dogfood-seed-'+Date.now();await write('/v1/changesets',{id:name,operations});const result=await write(`/v1/changesets/${name}/commit`,{});await write('/v1/releases',{id:name,entries:result.entries.map((e:any)=>({entry:e.entry,revision:e.revision,expected_published_revision:null}))});await write(`/v1/releases/${name}/publish`,{});}
// Upgrade journal routes and rich text by importing the already published demo revisions.
const published=JSON.parse(await readFile(new URL('../../supacms-site/content/published.json',import.meta.url),'utf8'));
const sourceModels=JSON.parse(await readFile(new URL('../../supacms-site/content/journal-models.json',import.meta.url),'utf8'));
for(const model of sourceModels){const live=(await cms.raw('get','/v1/models')).items.find((m:any)=>m.model_id===model.model_id);if(!live.schema.properties.route)await write(`/v1/models/${model.model_id}/versions`,{expected_version:live.version,schema:model.schema});}
const upgrades=[];for(const row of published.records.filter((r:any)=>r.model_id==='journal-article')){const live=await cms.raw('get','/v1/entries/{id}',{path:{id:row.entry_id}});if(!live.data.route)upgrades.push({action:'entry.replace',entry:row.entry_id,expected_revision:live.revision,data:row.data});}
if(upgrades.length){const name='dogfood-journal-'+Date.now();await write('/v1/changesets',{id:name,operations:upgrades});const result=await write(`/v1/changesets/${name}/commit`,{});await write('/v1/releases',{id:name,entries:result.entries.map((e:any)=>({entry:e.entry,revision:e.revision,expected_published_revision:1}))});await write(`/v1/releases/${name}/publish`,{});}
console.log('Website, guides, features and Fieldnotes are published through the real supaCMS API.');
