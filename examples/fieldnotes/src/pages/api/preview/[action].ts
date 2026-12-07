import type {APIRoute} from 'astro';
import {preview,json,localPost} from '../../../lib/cms';
export const ALL:APIRoute=async({request,params})=>{try{
 if(params.action==='enter')return await preview.enter(request);
 if(params.action==='exit')return preview.exit(request);
 if(params.action==='context'&&request.method==='GET')return json(await preview.context(request));
 if(params.action==='version'&&request.method==='POST'){localPost(request);let body:unknown;try{body=await request.json();}catch{return json({error:{code:'invalid_json',message:'Malformed JSON'}},400);}const entries=body&&typeof body==='object'&&!Array.isArray(body)?(body as {entries?:string[]}).entries:undefined;return json(await preview.version(request,entries));}
 return json({error:'Not found'},404);
}catch(e:any){const status=Number.isInteger(e?.status)&&e.status>=400&&e.status<=599?e.status:500;return json({error:{code:e.code??'preview_error',message:e.message}},status);}};
