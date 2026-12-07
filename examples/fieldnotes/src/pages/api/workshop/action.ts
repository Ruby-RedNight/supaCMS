import type {APIRoute} from 'astro';
import {execute} from '../../../lib/workshop';
import {json,localPost} from '../../../lib/cms';
export const POST:APIRoute=async({request})=>{try{localPost(request);const text=await request.text();if(text.length>256000)return json({error:{message:'Request too large'}},413);const body=JSON.parse(text);if(!body||typeof body!=='object'||Array.isArray(body)||typeof body.action!=='string')return json({error:{code:'invalid_request',message:'Expected a JSON object with an action string'}},400);return json(await execute(body.action,body));}catch(e:any){const status=Number.isInteger(e?.status)&&e.status>=400&&e.status<=599?e.status:422;return json({error:{code:e.code??'workshop_error',message:e.message,details:e.details},trace:e.trace??[]},status);}};
