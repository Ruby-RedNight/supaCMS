import {headers} from 'next/headers';
import type {NextRequest} from 'next/server';
import {QueryClient} from '@tanstack/query-core';
import type {Loader,LiveLoader} from 'astro/loaders';
import {createClient} from '../dist/sdk.js';
import {createNextPreview} from '../dist/next.js';
import {cmsQueryOptions} from '../dist/tanstack.js';
import {supaLoader,supaLiveLoader} from '../dist/astro.js';
const cms=createClient({url:'https://cms.test'});
const preview=createNextPreview(cms,{origin:'https://site.test',headers});
const route:(request:NextRequest)=>Promise<Response>=preview.GET;
const staticLoader:Loader=supaLoader({url:'https://cms.test',model:'story'});
const live=supaLiveLoader({url:'https://cms.test',model:'story'}) satisfies LiveLoader<Record<string,unknown>,{id:string},any>;
const result=new QueryClient().fetchQuery(cmsQueryOptions<{title:string}>(cms.content(),{model:'story'}));
result.then(page=>{const title:string=page.items[0].data.title;return title;});
// @ts-expect-error Unknown endpoints should not pass the typed request contract.
cms.request('get','/v1/not-real',{});
void route;void staticLoader;void live;
