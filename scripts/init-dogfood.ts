import {readFile,writeFile} from 'node:fs/promises';
import {connect,migrate} from '../src/db.js';
import {issueToken,secret} from '../src/auth.js';
import {createClient} from '@supabase/supabase-js';
import pg from 'pg';
const status=JSON.parse(await readFile('/tmp/supacms-local-status.json','utf8'));
const db=await connect(status.DB_URL);
try {
 await migrate(db);await db.exec(await readFile(new URL('../ops/runtime-role.sql',import.meta.url),'utf8'));
 const password=secret();await db.exec('ALTER ROLE supacms_runtime PASSWORD '+pg.escapeLiteral(password));
 let token:string;try{token=(await readFile('.dogfood-admin','utf8')).trim();}catch{token=await issueToken(db,'dogfood-admin',['admin']);await writeFile('.dogfood-admin',token,{mode:0o600});}
 const url=new URL(status.DB_URL);url.username='supacms_runtime';url.password=password;
 const client=createClient(status.API_URL,status.SERVICE_ROLE_KEY,{auth:{persistSession:false}});
 const {data}=await client.storage.getBucket('supacms');if(!data){const {error}=await client.storage.createBucket('supacms',{public:false,fileSizeLimit:52428800});if(error)throw error;}
 let key=secret();try{key=(await readFile('.dogfood.env','utf8')).match(/^DOGFOOD_KEY=(.+)$/m)?.[1]??key;}catch{}
 const config={DATABASE_URL:url.toString(),DOGFOOD_KEY:key,SUPABASE_URL:status.API_URL,SUPABASE_ANON_KEY:status.ANON_KEY,SUPABASE_SERVICE_ROLE_KEY:status.SERVICE_ROLE_KEY,SUPABASE_STORAGE_BUCKET:'supacms'};
 await writeFile('.dogfood.env',Object.entries(config).map(([k,v])=>`${k}=${v}`).join('\n')+'\n',{mode:0o600});
 await writeFile('../supacms-site/.dev.vars',`CMS_URL=http://127.0.0.1:4313\nDOGFOOD_KEY=${key}\n`,{mode:0o600});
 console.log('Supabase migrated; restricted CMS runtime role and private storage bucket configured.');
}finally{await db.close();}
