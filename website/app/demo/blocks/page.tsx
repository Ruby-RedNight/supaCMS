import { createClient } from '@supacms/client';
import { renderSiteBlocks } from '@supacms/client/blocks';
import '@supacms/client/blocks.css';
import { JournalHeader, JournalFooter } from '@/components/journal';
import { BlockExample } from '@/components/block-example';
import { getPublication } from '@/lib/cms';
import { articlePath } from '@/lib/content-links';
import './blocks.css';

export const metadata = { title: 'Site blocks in Fieldnotes' };
export default async function Blocks() {
  const { articles } = await getPublication();
  const blocks = [
    {
      _key: 'menu',
      kind: 'navigation',
      label: 'Fieldnotes reading list',
      items: [
        { _key: 'home', kind: 'link', label: 'Fieldnotes', href: '/demo' },
        {
          _key: 'read',
          kind: 'submenu',
          label: 'Read a story',
          links: articles.slice(0, 5).map((a) => ({
            _key: a.entry_id,
            kind: 'link',
            href: articlePath(a.data),
            label: a.data.title,
          })),
        },
        {
          _key: 'about',
          kind: 'link',
          label: 'How it works',
          href: '#block-questions',
        },
      ],
    },
    {
      _key: 'gallery',
      kind: 'carousel',
      heading: 'A day at Ridge Lake',
      slides: ['Morning pass', 'Copper bay', 'After dusk'].map(
        (caption, i) => ({
          _key: 'print-' + i,
          kind: 'slide',
          caption,
          image: 'ridge-view-' + i,
          alt: caption + ' with mountain ridges reflected on the lake',
        }),
      ),
    },
    {
      _key: 'questions',
      kind: 'faq',
      heading: 'How these blocks work',
      questions: [
        {
          _key: 'where',
          kind: 'question',
          question: 'What comes from the SDK?',
          answer:
            'The menu, carousel, these questions and the call to action use the client package from the release. Fieldnotes supplies the story paths, images and theme.',
        },
        {
          _key: 'order',
          kind: 'question',
          question: 'How do I control what editors can add?',
          answer:
            'In Content models, define a registered block field. Pick the allowed types and set list limits. Use a stable key for each item so reordering preserves its identity.',
        },
        {
          _key: 'shared',
          kind: 'question',
          question: 'Can the same menu appear on several pages?',
          answer:
            'Yes. Store the menu in a singleton and render that entry in the shared layout. In Studio, publish Site settings to make the change visible everywhere the site reads that menu.',
        },
      ],
    },
    {
      _key: 'next',
      kind: 'cta',
      heading: 'Make this page your own',
      body: 'Run the local editor to try a new layout, review a proposal or send a test form.',
      href: '/docs/studio',
      label: 'Start with Studio',
    },
  ];
  // All links and assets are resolved locally for this read-only example.
  const content = createClient({
    url: 'https://fieldnotes.invalid',
    fetch: async () => {
      throw Error('Unexpected remote request');
    },
  }).content();
  const html = await renderSiteBlocks(
    content,
    { id: 'fieldnotes-example', revision: 1, data: { blocks } },
    'blocks',
    {
      anchorPrefix: 'block-',
      assetUrl: (id) => '/prints/' + id + '.svg',
      formAction: false,
    },
  );
  return (
    <div className="journal">
      <JournalHeader />
      <main className="journal-wrap fn-library">
        <p className="mono-label">FIELDNOTES / CLIENT SDK 1.1.1</p>
        <h1>One page, four blocks.</h1>
        <p className="fn-deck">
          Choose a story, browse the lake prints and open a question. Inspect
          the exact data that built this page below.
        </p>
        <BlockExample html={html} />
        <details className="fn-inspector">
          <summary>Inspect the block data</summary>
          <pre>{JSON.stringify(blocks, null, 2)}</pre>
        </details>
      </main>
      <JournalFooter />
    </div>
  );
}
