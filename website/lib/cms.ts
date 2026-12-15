import { env } from 'cloudflare:workers';
import { cache } from 'react';
import { requestCMS } from './cms-client';
import { readPublication } from './content-model';
import { editionWebsite, publication, releaseGuides } from './edition';
function bindings() {
  const runtime = env as unknown as {
    CMS_URL?: string;
    DOGFOOD_KEY?: string;
    SHOWCASE_MODE?: string;
  };
  const url = runtime.CMS_URL ?? process.env.CMS_URL ?? '';
  const mode = runtime.SHOWCASE_MODE ?? process.env.SHOWCASE_MODE;
  const sample =
    mode === 'sample' ||
    !url ||
    (!mode && new URL(url).hostname.endsWith('.trycloudflare.com'));
  return { sample, url, key: runtime.DOGFOOD_KEY ?? process.env.DOGFOOD_KEY };
}
export function sampleMode() {
  return bindings().sample;
}
export function connection() {
  const { sample, url, key } = bindings();
  return sample ? { url: '' } : { url, key };
}
export async function cmsJSON(path: string, body?: unknown) {
  const r = await requestCMS(connection(), path, {
    method: body === undefined ? 'GET' : 'POST',
    body,
  });
  if (!r.ok)
    throw new Error(
      `supaCMS API returned ${r.status}; no snapshot fallback was used`,
    );
  return r.json() as Promise<any>;
}
export const getWebsite = cache(async () => {
  if (sampleMode()) return editionWebsite();
  const result = await cmsJSON('/v1/content/query', {
    model: 'site-home',
    expand: 1,
  });
  const root = result.items.find((r: any) => r.entry_id === 'site-home');
  if (!root) throw new Error('Publish the site-home CMS entry first');
  const resolve = (ids: string[]) =>
    ids.map((id) => {
      const row = result.included[id];
      if (!row)
        throw new Error('Published website reference is unavailable: ' + id);
      return { ...row.data, entry_id: row.entry_id, revision: row.revision };
    });
  return {
    home: root.data,
    revision: root.revision,
    features: resolve(root.data.features),
    guides: [
      ...releaseGuides,
      ...resolve(root.data.guides).filter(
        (g) => !releaseGuides.some((r) => r.slug === g.slug),
      ),
    ],
  };
});
export const getPublication = cache(async () => {
  if (sampleMode()) return publication;
  const pages = await Promise.all(
    [
      'journal-site',
      'journal-article',
      'journal-author',
      'journal-collection',
    ].map((model) => cmsJSON('/v1/content/query', { model, limit: 100 })),
  );
  return readPublication({
    generated_at: new Date().toISOString(),
    source: 'live supaCMS API',
    mode: 'live',
    records: pages.flatMap((p) => p.items),
  });
});
