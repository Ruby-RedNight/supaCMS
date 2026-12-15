import { mkdir, readFile, writeFile, unlink } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { fetchPublication } from '../lib/fetch-content.mjs';
import { readPublication } from '../lib/content-model.ts';
if (existsSync('.env')) process.loadEnvFile('.env');
if (!process.env.CMS_URL)
  throw new Error(
    'Set CMS_URL to your running supaCMS API. This command reads public content and requires no management token.',
  );
const next = await fetchPublication(process.env.CMS_URL);
readPublication(next);
const queryUrl = new URL(process.env.CMS_URL);
queryUrl.pathname = queryUrl.pathname.replace(/\/$/, '') + '/v1/content/query';
const linkResponse = await fetch(queryUrl, {
  method: 'POST',
  redirect: 'error',
  signal: AbortSignal.timeout(30000),
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ model: 'journal-article', expand: 1, limit: 100 }),
});
if (!linkResponse.ok) throw new Error('Unable to refresh CMS link inspection');
const links = await linkResponse.json();
const articles = next.records.filter((r) => r.model_id === 'journal-article');
if (
  !Array.isArray(links.items) ||
  links.next_cursor ||
  links.items.length !== articles.length ||
  links.items.some(
    (r) =>
      !articles.some(
        (a) => a.entry_id === r.entry_id && a.revision === r.revision,
      ),
  )
)
  throw new Error(
    'Publication changed during export; retry to capture matching links',
  );

const content = new URL('../content/published.json', import.meta.url),
  publicDir = new URL('../public/content/', import.meta.url);
let previous;
try {
  previous = JSON.parse(await readFile(content, 'utf8'));
} catch {
  previous = { records: [] };
}
await mkdir(new URL('../content/', import.meta.url), { recursive: true });
await mkdir(publicDir, { recursive: true });
for (const record of previous.records)
  if (
    /^[a-zA-Z0-9_-]+$/.test(record.entry_id) &&
    !next.records.some((item) => item.entry_id === record.entry_id)
  )
    await unlink(new URL(`${record.entry_id}.json`, publicDir)).catch(
      (error) => {
        if (error.code !== 'ENOENT') throw error;
      },
    );
for (const record of next.records) {
  if (!/^[a-zA-Z0-9_-]+$/.test(record.entry_id))
    throw new Error('Invalid CMS entry ID');
  await writeFile(
    new URL(`${record.entry_id}.json`, publicDir),
    JSON.stringify(record, null, 2) + '\n',
  );
}
await writeFile(
  new URL('links.json', publicDir),
  JSON.stringify(links, null, 2) + '\n',
);
await writeFile(content, JSON.stringify(next, null, 2) + '\n');
await writeFile(
  new URL('published.json', publicDir),
  JSON.stringify(next, null, 2) + '\n',
);
console.log(
  `Refreshed ${next.records.length} published content records. Build and deploy the site to show the update.`,
);
