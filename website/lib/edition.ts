import published from '../content/published.json' with { type: 'json' };
import editorial from '../content/editorial-seed.json' with { type: 'json' };
import guides from '../content/release-guides.json' with { type: 'json' };
import { readPublication } from './content-model.ts';
import { filterStories } from './filter-stories.ts';

const path = {
  entry_id: 'publishing-workflow',
  model_id: 'journal-collection',
  model_version: 1,
  revision: 1,
  data: {
    title: 'From a contract to a published page',
    description:
      'Start with a content model, see how a website renders it, then review the release.',
    route: '/demo/collections/publishing-workflow',
    articles: [
      'agents-need-contracts',
      'content-without-the-chrome',
      'publish-with-intent',
    ],
  },
};
export const edition = {
  ...published,
  mode: 'release',
  source: 'Fieldnotes · supaCMS 1.1.1 sample',
  records: [...published.records, path],
};
export const publication = readPublication(edition);
export function sampleStories(filters: Parameters<typeof filterStories>[1]) {
  return filterStories(publication.articles, filters);
}
export const deck = {
  revision: 1,
  model_id: 'slideshow',
  entry_id: 'agent-slideshow',
  data: {
    title: 'One menu, many pages',
    description: 'Follow an editor from a new link to a published header.',
    slides: [
      {
        _key: 'model',
        title: 'Start with a singleton',
        theme: 'forest',
        body: 'Use one Site settings record for your shared header. Give each item a stable key, even when you reorder links.',
      },
      {
        _key: 'destination',
        title: 'Choose a destination',
        theme: 'mint',
        body: 'Label the link “Gear” and choose Ridge flask. The renderer follows the product’s current path even if the address changes.',
      },
      {
        _key: 'review',
        title: 'Review the shared change',
        theme: 'ink',
        body: 'Check the draft on a story and a product page. Publish Site settings once to update both headers.',
      },
    ],
  },
};
export const releaseGuides = guides;
export function editionWebsite() {
  const entries = new Map(editorial.entries.map((e) => [e.id, e.data]));
  const home = entries.get('site-home');
  if (!home?.features || !home.guides) throw Error('Missing sample navigation');
  const resolve = (ids: string[]) =>
    ids.map((entry_id) => {
      const data = entries.get(entry_id);
      if (!data?.body) throw Error('Missing sample content: ' + entry_id);
      return { ...data, entry_id, revision: 1 };
    });
  return {
    home: {
      ...home,
      demo_description:
        'Read a story, follow a shared author and inspect the JSON behind the page. This edition uses published sample records.',
    },
    revision: 1,
    features: resolve(home.features),
    guides: [...guides, ...resolve(home.guides)],
  };
}
