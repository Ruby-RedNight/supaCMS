import type {APIRoute} from 'astro';
import {preview,json,localPost} from '../../../lib/cms';
export const ALL:APIRoute=async({request,params})=>{try{
 if(params.action==='enter')return await preview.enter(request);
 if(params.action==='exit')return preview.exit(request);
 if(params.action==='context'&&request.method==='GET')return json(await preview.context(request));
 if(params.action==='version'&&request.method==='POST'){localPost(request);const body=await request.json();return json(await preview.version(request,body.entries));}
 return json({error:'Not found'},404);
}catch(e:any){return json({error:{code:e.code??'preview_error',message:e.message}},e.status??500);}};
