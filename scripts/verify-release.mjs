import assert from 'node:assert/strict';
import {mkdtemp, readFile, writeFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {spawn} from 'node:child_process';

const root = fileURLToPath(new URL('../', import.meta.url));
const artifacts = resolve(root, 'dist/release');
const work = await mkdtemp(join(tmpdir(), 'supacms-clean-install-'));
const environment = {...process.env};
// A release smoke check must never inherit a hosted target or token.
for (const name of Object.keys(environment)) if (/^(CMS_|SUPABASE_|SUPACMS_|DATABASE_URL$|DATABASE_POOL_MAX$|PGLITE_DIR$|WEBHOOK_|WORKER_SECRET$|SHOWCASE_|DOGFOOD_|API_RATE_LIMIT_|SCHEDULER_|CORS_)/.test(name)) delete environment[name];
environment.npm_config_audit = 'false';
environment.npm_config_fund = 'false';
const run = (command, args, cwd) => new Promise((resolve, reject) => {
  const child = spawn(command, args, {cwd, env: environment, stdio: 'inherit'});
  child.on('error', reject);
  child.on('close', code => code === 0 ? resolve() : reject(new Error(`${command} failed (${code})`)));
});
try {
  const manifest = JSON.parse(await readFile(join(artifacts, 'release-manifest.json'), 'utf8'));
  for (const [name, expected] of Object.entries(manifest.artifacts)) {
    assert.match(name, /^[a-zA-Z0-9._-]+$/);
    assert.equal(createHash('sha256').update(await readFile(join(artifacts, name))).digest('hex'), expected, name);
  }
  await run('tar', ['-xzf', join(artifacts, 'supacms-source.tar.gz'), '-C', work], root);
  const source = join(work, 'supacms');
  const inventory = JSON.parse(await readFile(join(source, 'SOURCE-MANIFEST.json'), 'utf8'));
  for (const [name, expected] of Object.entries(inventory.files)) {
    assert.ok(!name.split('/').includes('..'));
    assert.equal(createHash('sha256').update(await readFile(join(source, name))).digest('hex'), expected, name);
  }
  await run('npm', ['ci', '--prefer-offline'], source);
  for (const pkg of ['client', 'studio']) {
    await run('npm', ['ci', '--prefer-offline', '--prefix', 'packages/' + pkg], source);
  }
  await run('npm', ['run', 'studio:build'], source);
  await run('npm', ['run', 'migrate'], source);
  await writeFile(join(source, 'release-smoke.ts'), `
import assert from 'node:assert/strict';
import {connect} from './src/db.ts';
import {createApp} from './src/app.ts';
import {issueToken} from './src/auth.ts';
import {SupaCMS} from './src/sdk.ts';
const db=await connect(undefined,'.data');
try {
 const app=createApp(db,{rateLimit:0});
 assert.equal((await app.request('/ready')).status,200);
 const token=await issueToken(db,'release-check',['admin']);
 const cms=new SupaCMS('http://release.local',token,async(url,init)=>app.request(String(url),init));
 await cms.raw('post','/v1/models',{body:{id:'page',schema:{type:'object',properties:{title:{type:'string'}},required:['title']}},idempotencyKey:'model'});
 await cms.raw('post','/v1/entries',{body:{id:'home',model:'page',data:{title:'Release check'}},idempotencyKey:'entry'});
 assert.equal((await app.request('/v1/content/home')).status,404);
 await cms.raw('post','/v1/entries/home/publish',{body:{revision:1,expected_published_revision:null},idempotencyKey:'publish'});
 assert.equal((await cms.raw('get','/v1/content/home',{token:null})).revision,1);
 assert.equal((await app.request('/v1/internal/tick',{method:'POST',headers:{Authorization:'Bearer x'}})).status,503);
 const worker=createApp(db,{rateLimit:0,realtime:false,workerSecret:'release-tick-secret'});
 assert.deepEqual(await (await worker.request('/v1/internal/tick',{method:'POST',headers:{Authorization:'Bearer release-tick-secret'}})).json(),{schedules:0,expirations:0,webhooks:0});
 console.log('Clean archive migration, SDK writes, draft isolation, and public delivery passed');
} finally {await db.close();}
`);
  await run('node', ['--import', 'tsx', 'release-smoke.ts'], source);
  // Exercise the real process entrypoint as well as the in-process API.
  const api = spawn('node', ['--import', 'tsx', 'src/server.ts'], {
    cwd: source, env: {...environment, HOST: '127.0.0.1', PORT: '0', PGLITE_DIR: '.data', SCHEDULER_ENABLED: 'false'},
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const exited = new Promise(resolve => { api.once('exit', resolve); api.once('error', resolve); });
  try {
    const port = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('API startup timed out')), 20000);
      api.once('error', error => { clearTimeout(timer); reject(error); });
      api.once('exit', () => { clearTimeout(timer); reject(new Error('API exited before startup')); });
      let output = '';
      api.stdout.on('data', data => {
        output += data;
        const match = output.match(/listening on port (\d+)/);
        if (match) { clearTimeout(timer); resolve(match[1]); }
      });
    });
    assert.equal((await fetch(`http://127.0.0.1:${port}/ready`, {signal: AbortSignal.timeout(10000)})).status, 200);
    const published = await fetch(`http://127.0.0.1:${port}/v1/content/home`, {signal: AbortSignal.timeout(10000)});
    assert.equal(published.status, 200);
    assert.equal((await published.json()).revision, 1);
    console.log('Released API starts and serves persistent published content over HTTP');
  } finally {
    api.kill('SIGTERM');
    const force = setTimeout(() => api.kill('SIGKILL'), 10000);
    await exited;
    clearTimeout(force);
  }
  const consumer = join(work, 'consumer');
  await run('node', ['-e', "require('fs').mkdirSync(process.argv[1])", consumer], work);
  await writeFile(join(consumer, 'package.json'), JSON.stringify({private: true, type: 'module'}));
  await run('npm', ['install', '--prefer-offline', join(artifacts, `supacms-client-${manifest.version}.tgz`)], consumer);
  await run('node', ['--input-type=module', '-e', "for (const name of ['@supacms/client','@supacms/client/blocks','@supacms/client/delivery','@supacms/client/server','@supacms/client/preview','@supacms/client/tanstack','@supacms/client/next','@supacms/client/astro']) await import(name); console.log('Packaged SDK imports passed in a separate consumer')"], consumer);
  await run('node', ['--import', 'tsx', 'scripts/verify-mcp-package.ts', join(artifacts, `supacms-mcp-${manifest.version}.tgz`)], source);
  console.log('Release verification passed. No hosted services or existing content were changed.');
} finally {
  await rm(work, {recursive: true, force: true});
}
