import {defineMiddleware} from 'astro:middleware';
export const onRequest=defineMiddleware(async(context,next)=>{
 const url=new URL(context.request.url);
 if(!['127.0.0.1','localhost'].includes(url.hostname))return new Response('Local Fieldnotes only',{status:403});
 if(!['GET','HEAD'].includes(context.request.method)&&context.request.headers.get('origin')!==url.origin)return new Response('Same-origin request required',{status:403});
 try{const response=await next();response.headers.set('Cache-Control','no-store');response.headers.set('Referrer-Policy','no-referrer');return response;}catch(error:any){
  const status=Number.isInteger(error?.status)&&error.status>=400&&error.status<=599?error.status:500;const msg=status===401?'This preview has ended. Open a new preview from the workshop.':status===404?'This page is not visible in the current content view.':'The CMS could not complete this request. Check the local server and try again.';
  return new Response(`<!doctype html><html><head><meta name="viewport" content="width=device-width"><title>Fieldnotes · ${status}</title></head><body style="font:18px/1.7 system-ui;padding:8vw;max-width:700px"><h1>${msg}</h1><p><a href="/workshop">Return to the workshop</a></p><form method="post" action="/api/preview/exit"><button>Exit preview</button></form></body></html>`,{status,headers:{'Content-Type':'text/html','Cache-Control':'no-store','Referrer-Policy':'no-referrer'}});
 }
});
