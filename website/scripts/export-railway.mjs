import {
  cp,
  mkdir,
  writeFile,
  readFile,
  stat,
  mkdtemp,
  rename,
  rm,
} from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { unstable_dev } from 'wrangler';
import { edition, editionWebsite, deck } from '../lib/edition.ts';

const downloads = process.argv.includes('--include-downloads');
const site = editionWebsite();
const pages = [
  '/',
  '/demo',
  '/demo/blocks',
  '/demo/edit',
  '/demo/forms',
  '/demo/library',
  '/demo/slideshow',
  '/demo/presentations/' + deck.entry_id,
  '/docs',
  '/reference',
  '/playground',
  ...site.guides.map((g) => '/docs/' + g.slug),
  ...site.features.map((f) => f.route),
  ...edition.records.flatMap((r) =>
    r.model_id === 'journal-author'
      ? ['/demo/authors/' + r.entry_id]
      : r.data.route
        ? [r.data.route]
        : [],
  ),
];
const data = [
  '/api-index.md',
  '/llms.txt',
  '/llms-full.txt',
  '/content/published.md',
  '/content/' + deck.entry_id + '.md',
  ...edition.records.map((r) => '/content/' + r.entry_id + '.md'),
  '/content/published.json',
  '/content/' + deck.entry_id + '.json',
  ...edition.records.map((r) => '/content/' + r.entry_id + '.json'),
  ...site.guides.map((g) => '/docs-text/' + g.slug + '.md'),
];
const dir = await mkdtemp('./.railway-export-');
const links = new Set();
const worker = await unstable_dev('dist/server/index.js', {
  config: 'dist/server/wrangler.json',
  port: 0,
  vars: { SHOWCASE_MODE: 'sample' },
  experimental: { disableExperimentalWarning: true },
});
try {
  for (const asset of [
    '_next',
    'favicon.svg',
    'prints',
    'openapi.json',
    '_headers',
  ])
    await cp('dist/client/' + asset, join(dir, asset), {
      recursive: true,
      filter: (file) => !file.endsWith('.map'),
    });
  if (downloads) {
    // Old tarballs may still be present in public/. Ship only the checked release.
    const source = 'dist/client/downloads';
    const output = join(dir, 'downloads');
    const sums = await readFile(join(source, 'SHA256SUMS'), 'utf8');
    const manifest = JSON.parse(
      await readFile(join(source, 'release-manifest.json'), 'utf8'),
    );
    const expected = new Set([
      ...Object.keys(manifest.artifacts),
      'release-manifest.json',
    ]);
    if (expected.size !== 6) throw Error('Unexpected release inventory');
    await mkdir(output);
    for (const line of sums.trim().split('\n')) {
      const match = /^([a-f0-9]{64})  ([a-zA-Z0-9._-]+)$/.exec(line);
      if (!match || !expected.delete(match[2]))
        throw Error('Unexpected release checksum');
      const [, hash, name] = match;
      const bytes = await readFile(join(source, name));
      if (
        createHash('sha256').update(bytes).digest('hex') !== hash ||
        (name !== 'release-manifest.json' && manifest.artifacts[name] !== hash)
      )
        throw Error('Release checksum mismatch for ' + name);
      await writeFile(join(output, name), bytes);
    }
    if (expected.size) throw Error('Missing release checksums');
    await writeFile(join(output, 'SHA256SUMS'), sums);
  }
  await writeFile(
    join(dir, 'vercel.json'),
    JSON.stringify({ cleanUrls: true, trailingSlash: false }),
  );
  for (const route of new Set([...pages, ...data])) {
    const html = pages.includes(route);
    const res = await worker.fetch(route);
    let body = await res.text();
    if (
      res.status !== 200 ||
      (html &&
        (!body.includes('</html>') ||
          body.includes('NEXT_HTTP_ERROR_FALLBACK'))) ||
      (route.endsWith('.json') && !JSON.parse(body))
    )
      throw Error('Render failed ' + route + ' ' + res.status);
    if (
      route === '/content/published.json' &&
      JSON.parse(body).mode !== 'release'
    )
      throw Error('Only sample content may be published');
    if (!downloads)
      body = body
        .replaceAll('/downloads/openapi.json', '/openapi.json')
        .replaceAll(
          '/downloads/',
          'https://github.com/Ruby-RedNight/supaCMS/releases/download/v1.1.1/',
        )
        .replaceAll('Download source', 'Source (repository access required)');
    if (html)
      for (const [, url] of body.matchAll(/(?:href|src)="(\/[^"]*)"/g))
        links.add(new URL(url, 'https://example.org').pathname);
    const path = join(
      dir,
      route === '/' ? 'index.html' : html ? route + '.html' : route,
    );
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, body);
  }
  const missing = [];
  for (const url of links)
    if (
      !(await stat(join(dir, url)).catch(() => null)) &&
      !(await stat(join(dir, url + '.html')).catch(() => null))
    )
      missing.push(url);
  if (missing.length) throw Error('Missing links: ' + missing.join(', '));
  await rm('out', { recursive: true, force: true });
  await rename(dir, 'out');
  console.log(
    'Exported',
    pages.length,
    'pages and',
    data.length,
    'data routes. Checked',
    links.size,
    'links. Bundled downloads:',
    downloads,
  );
} finally {
  await worker.stop();
  await rm(dir, { recursive: true, force: true });
}
