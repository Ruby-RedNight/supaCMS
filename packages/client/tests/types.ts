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
const patched=cms.request('patch','/v1/entries/{id}',{path:{id:'home'},body:{expected_revision:1,operations:[{op:'set',path:'/title',value:'Home'}]},idempotencyKey:'patch-home'});
patched.then(entry=>{const status:'draft'|'published'|'draft_changes'|'archived'=entry.status;const model:string=entry.model;return [status,model];});
cms.request('delete','/v1/preview-sessions/{id}',{path:{id:'session'},idempotencyKey:'revoke-session'}).then(result=>{const revoked:true=result.revoked;return revoked;});
// @ts-expect-error PATCH requires a body.
cms.request('patch','/v1/entries/{id}',{path:{id:'home'},idempotencyKey:'patch-home'});
// @ts-expect-error Writes declare a required idempotency key.
cms.request('delete','/v1/releases/{id}/schedule',{path:{id:'r'},body:{expected_version:1}});
// @ts-expect-error Legacy verb routes are not part of the v1 contract.
cms.request('post','/v1/entries/{id}/patch',{path:{id:'home'}});
cms.content().get<{title:string}>('home').then(entry=>{
  const id:string=entry.id;const title:string=entry.data.title;
  // @ts-expect-error Entries use id/model, not the pre-v1 entry_id/model_id fields.
  entry.entry_id;
  return [id,title];
});
void route;void staticLoader;void live;

import { defineBlock, createBlockRegistry } from '../dist/sdk.js';
const grid = defineBlock({
  id: 'product-grid',
  name: 'Product grid',
  fields: {
    heading: { type: 'string' },
    products: { type: 'array', items: { type: 'string', 'x-cms-reference': 'products' } },
    columns: { type: 'integer', enum: [2, 3, 4] },
  },
  required: ['products'],
  render(row, context: { currency: string }) {
    const products: string[] = row.products;
    const columns: 2 | 3 | 4 | undefined = row.columns;
    const heading: string | undefined = row.heading;
    return context.currency + (heading ?? '') + (columns ?? 2) + products.join();
  },
});
const gridRegistry = createBlockRegistry([grid]);
const output: string | undefined = gridRegistry.render(
  { _key: 'first', kind: 'product-grid', products: ['a'] },
  { currency: 'USD' },
);
void output;
