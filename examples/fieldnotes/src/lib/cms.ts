import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {SupaCMS,createClient} from '@supacms/client';
import {createPreviewSession} from '@supacms/client/server';
export const origin=process.env.FIELDNOTES_ORIGIN??'http://127.0.0.1:4321';
export const cmsUrl=process.env.FIELDNOTES_CMS_URL??'http://127.0.0.1:4310';
export const cms=createClient({url:cmsUrl});
export const preview=createPreviewSession(cms,{origin,cookieName:'fieldnotes_preview'});
export async function workshopCredentials(){
 if(process.env.FIELDNOTES_SESSION)return JSON.parse(process.env.FIELDNOTES_SESSION);
 return JSON.parse(await readFile(resolve(process.cwd(),'.credentials.json'),'utf8'));
}
export async function client(role='editor') {return new SupaCMS(cmsUrl,(await workshopCredentials())[role]);}
export async function admin(){if(process.env.FIELDNOTES_SESSION)return client('admin');return new SupaCMS(cmsUrl,(await readFile(resolve(process.cwd(),'../../.dogfood-admin'),'utf8')).trim());}
export const json=(value:unknown,status=200)=>Response.json(value,{status,headers:{'Cache-Control':'no-store'}});
export function localPost(request:Request){const u=new URL(request.url);if(u.origin!==origin||request.headers.get('origin')!==origin)throw Object.assign(new Error('Use this workshop from its local origin.'),{status:403});}
export const isPreview=(request:Request)=>(request.headers.get('cookie')??'').split(';').some(c=>c.trim().startsWith('fieldnotes_preview='));
export async function contentFor(request:Request){if(new URL(request.url).searchParams.has('_preview')&&!isPreview(request))throw Object.assign(new Error('This preview has ended. Exit preview to return to the published site.'),{status:401});return preview.content(request);}

export async function pageData<T>(read:()=>Promise<T>):Promise<{data:T;error?:never}|{data?:never;error:Response}>{try{return {data:await read()};}catch(e:any){const status=[401,403,404].includes(e.status)?e.status:503;const message=status===401?'This preview has ended. Open a fresh preview from the workshop.':status===404?'This page is not visible in this content view.':'The CMS could not load this page.';return {error:new Response(`<!doctype html><html><head><title>Fieldnotes</title><meta name="viewport" content="width=device-width"></head><body style="font:18px/1.7 system-ui;padding:8vw"><h1>${message}</h1><a href="/workshop">Open workshop</a><form method="post" action="/api/preview/exit"><button>Exit preview</button></form></body></html>`,{status,headers:{'Content-Type':'text/html','Cache-Control':'no-store'}})};}}
