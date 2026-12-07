import type {APIRoute} from 'astro';
import {execute} from '../../../lib/workshop';
import {json,localPost} from '../../../lib/cms';
export const POST:APIRoute=async({request})=>{try{localPost(request);const text=await request.text();if(text.length>256000)return json({error:{message:'Request too large'}},413);const body=JSON.parse(text);return json(await execute(body.action,body));}catch(e:any){return json({error:{code:e.code??'workshop_error',message:e.message,details:e.details},trace:e.trace??[]},e.status??422);}};
