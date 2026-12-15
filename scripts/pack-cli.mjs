// Stage only the runtime, generated Studio build and explicit deployment assets.
import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const root = JSON.parse(await readFile('package.json', 'utf8'));
execFileSync('npm', ['run', 'studio:build'], {
  stdio: 'inherit',
  env: {
    ...process.env,
    VITE_CMS_URL: '',
    VITE_SUPABASE_URL: '',
    VITE_SUPABASE_PUBLISHABLE_KEY: '',
  },
});
const stage = await mkdtemp(join(tmpdir(), 'supacms-pack-'));
try {
  const deps = { ...root.dependencies, supabase: root.devDependencies.supabase };
  delete deps.tsx;

  const pkg = {
    name: 'supacms',
    version: root.version,
    description: 'The editorial layer for Supabase',
    license: root.license,
    bin: root.bin,
    type: 'module',
    engines: root.engines,
    dependencies: deps,
  };
  await writeFile(join(stage, 'package.json'), JSON.stringify(pkg, null, 2));
  await mkdir(join(stage, 'bin'));
  await writeFile(
    join(stage, 'bin/supacms.mjs'),
    "#!/usr/bin/env node\nimport { main } from '../scripts/cli.mjs';\nawait main();\n",
    { mode: 0o755 },
  );
  await build({
    entryPoints: ['scripts/cli.ts', 'scripts/studio.ts'],
    outdir: join(stage, 'scripts'),
    platform: 'node',
    target: 'node22',
    bundle: true,
    splitting: true,
    format: 'esm',
    external: Object.keys(deps),
    outExtension: { '.js': '.mjs' },
  });
  const files = [
    'LICENSE',
    'LICENSE-NOTICE.md',
    'docs/CLI.md',
    'docs/HOSTED.md',
    'docs/DEPLOYMENT.md',
    'ops/runtime-role.sql',
    'ops/realtime-delivery.sql',
    'ops/pg-cron-tick.sql',
    'ops/supabase-health.sql',
    'supabase/config.toml',
    'supabase/functions/supacms/index.ts',
    'supabase/functions/supacms/app.bundle.js',
    'supabase/functions/supacms/deno.json',
    ...(await readdir('migrations'))
      .filter(f => /^\d+_.+\.sql$/.test(f))
      .map(f => 'migrations/' + f),
    'packages/studio/dist/index.html',
    ...(await readdir('packages/studio/dist/assets'))
      .filter(f => /\.(js|css|woff2|svg|png)$/.test(f))
      .map(f => 'packages/studio/dist/assets/' + f),
  ];
  for (const file of files) await cp(file, join(stage, file));
  await cp('docs/CLI.md', join(stage, 'README.md'));
  await mkdir('dist', { recursive: true });
  execFileSync(
    'npm',
    ['pack', stage, '--pack-destination', 'dist', '--ignore-scripts', '--silent'],
    { stdio: 'inherit' },
  );
} finally {
  await rm(stage, { recursive: true, force: true });
}
