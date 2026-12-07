import { AsyncLocalStorage } from 'node:async_hooks';
export type ContentHook=(input:{entry:string;model:string;actor:string;data:Record<string,any>})=>Record<string,any>|Promise<Record<string,any>>;
/** Trusted application code only. Keep hooks deterministic and free of external side effects. */
export type ContentHooks=Record<string,ContentHook[]>;
export const hookContext=new AsyncLocalStorage<ContentHooks>();
export async function runHooks(entry:string,model:string,actor:string,data:Record<string,any>){
 let result=structuredClone(data);
 for(const hook of [...(hookContext.getStore()?.['*']??[]),...(hookContext.getStore()?.[model]??[])])result=await hook({entry,model,actor,data:result});
 return result;
}
