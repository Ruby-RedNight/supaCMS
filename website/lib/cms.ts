import type { RecordEntry } from './content-model';
import { env } from 'cloudflare:workers';
import { cache } from 'react';
import { requestCMS } from './cms-client';
import { readPublication } from './content-model';
import { editionWebsite, publication, releaseGuides } from './edition';

type Page = {
  title: string;
  slug: string;
  body: string;
  route: string;
  summary?: string;
  text?: string;
};
type Guide = Page & { summary: string };
type Feature = Page & { text: string };
type Home = ReturnType<typeof editionWebsite>['home'] & {
  features: string[];
  guides: string[];
};
type SiteQuery = {
  items: RecordEntry<Home>[];
  included: Record<string, RecordEntry<Page>>;
};
type Website = {
  home: ReturnType<typeof editionWebsite>['home'];
  revision: number;
  guides: Omit<Guide, 'route'>[];
  features: (Feature & { entry_id: string; revision: number })[];
};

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
export async function cmsJSON<T = { items: RecordEntry<unknown>[] }>(
  path: string,
  body?: unknown,
) {
  const r = await requestCMS(connection(), path, {
    method: body === undefined ? 'GET' : 'POST',
    body,
  });
  if (!r.ok)
    throw new Error(
      `supaCMS API returned ${r.status}; no snapshot fallback was used`,
    );
  return r.json() as Promise<T>;
}
export const getWebsite = cache(async (): Promise<Website> => {
  if (sampleMode()) return editionWebsite() as Website;
  const result = await cmsJSON<SiteQuery>('/v1/content/query', {
    model: 'site-home',
    expand: 1,
  });
  const root = result.items.find((r) => r.entry_id === 'site-home');
  if (!root) throw new Error('Publish the site-home CMS entry first');
  const resolve = <T extends Page>(ids: string[]) =>
    ids.map((id) => {
      const row = result.included[id];
      if (!row)
        throw new Error('Published website reference is unavailable: ' + id);
      return {
        ...(row.data as T),
        entry_id: row.entry_id,
        revision: row.revision,
      };
    });
  return {
    home: root.data,
    revision: root.revision,
    features: resolve<Feature>(root.data.features),
    guides: [
      ...releaseGuides,
      ...resolve<Guide>(root.data.guides).filter(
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
