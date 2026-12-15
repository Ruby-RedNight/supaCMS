import { createClient } from '@supacms/client';
import Link from '@/components/site-link';
import { compositionBlocks, renderSiteBlocks } from '@supacms/client/blocks';
import '@supacms/client/blocks.css';
import { JournalHeader, JournalFooter } from '@/components/journal';
import { BlockExample } from '@/components/block-example';
import { getPublication } from '@/lib/cms';
import { articlePath } from '@/lib/content-links';
import './blocks.css';

const notes = {
  navigation: [
    'Open “Read a story” to see links from the Fieldnotes archive. Press Escape to close the menu and return focus to its label.',
    'The items list takes 1–16 links or submenus. Each submenu holds 1–12 links. Reorder a story by moving its whole record, keeping its _key.',
  ],
  carousel: [
    'Use the arrows to step through three views of Ridge Lake. Advance past the last print to return to morning.',
    'The slides list holds 1–16 records. Each pairs an image ID with required alt text. Captions travel with the image when you change the order.',
  ],
  faq: [
    'Open two answers together to compare them. Each question expands independently, even without JavaScript.',
    'Keep the question and answer together in one keyed record. The questions list accepts 1–30 of these pairs.',
  ],
  cta: [
    'Follow the link to try editing a story in this browser.',
    'A single action needs a heading, a label and a destination. Use a path like this one or reference an entry so the link can follow its published URL.',
  ],
  form: [
    'This example is disabled. It collects no information. To accept responses, provide a same-origin handler in your own site.',
    'The fields list accepts 1–20 inputs. Choose text, email, phone, long text or checkbox. Each answer uses the field’s key, so changing a label preserves its identity.',
  ],
  feature: [
    'Use a feature for a section opener, an announcement or a short note within a larger layout.',
    'The heading stands on its own. Add an eyebrow or body when needed. The tone field selects mist, forest or sand, styled here by Fieldnotes.',
  ],
  testimonial: [
    'Set a voice apart from the surrounding copy. The same quote can stand alone or appear inside a grid or column.',
    'The quote is required. An optional author field supplies the attribution, which the renderer places in a citation.',
  ],
  columns: [
    'Compare the wide field report with the narrower margin notes. On a narrow screen, the notes move first.',
    'Left and right are separate lists of up to four blocks each. Move a feature or testimonial within its list. The split and mobile settings control width and reading order independently.',
  ],
  grid: [
    'Follow the crossing from dawn to dusk. The cards flow in list order and stack on narrow screens.',
    'The cards list holds up to 12 features or testimonials. Set count to 2, 3 or 4 for the number across. Change the order by moving keyed cards.',
  ],
};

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
            'Every example uses the renderer in the released client package. Fieldnotes supplies the story paths, images and theme.',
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
      heading: 'Take a turn at the desk',
      body: 'Edit a story, reorder a list and compare your draft with the original.',
      href: '/demo/edit',
      label: 'Open the editor',
    },
    {
      _key: 'letters',
      kind: 'form',
      heading: 'Write to Fieldnotes',
      fields: [
        {
          _key: 'reply',
          kind: 'input',
          type: 'email',
          label: 'Email address',
          autocomplete: 'email',
          required: true,
        },
        {
          _key: 'note',
          kind: 'input',
          type: 'textarea',
          label: 'Your field note',
          hint: 'Tell us where you stopped on the trail.',
          required: true,
        },
        {
          _key: 'credit',
          kind: 'input',
          type: 'checkbox',
          label: 'You may publish this note.',
        },
      ],
      submitLabel: 'Send note',
      success: 'Thanks for sharing your field note.',
    },
    {
      _key: 'dispatch',
      kind: 'feature',
      eyebrow: 'Dispatch from the north shore',
      heading: 'The ferry is running again',
      body: 'For the first time since the ice went out, you can walk from the station to the pier and catch the seven o’clock crossing.',
      tone: 'forest',
    },
    {
      _key: 'voice',
      kind: 'testimonial',
      quote:
        'We used to tell the time by the sound of the boat rounding the point.',
      author: 'Mara Ellis, north shore resident',
    },
    {
      _key: 'margins',
      kind: 'columns',
      split: 'Wider left',
      mobile: 'Right first',
      left: [
        {
          _key: 'report',
          kind: 'feature',
          eyebrow: 'Field report',
          heading: 'A second spring',
          body: 'On the south bank the apples had set. Across the water, in the shade of the ridge, the orchards were still white with blossom.',
          tone: 'mist',
        },
      ],
      right: [
        {
          _key: 'date',
          kind: 'feature',
          eyebrow: 'Notebook',
          heading: 'May 24',
          tone: 'forest',
        },
        {
          _key: 'aside',
          kind: 'testimonial',
          quote: 'A week’s difference in a mile of water.',
          author: 'From the ferry log',
        },
      ],
    },
    {
      _key: 'itinerary',
      kind: 'grid',
      count: 3,
      heading: 'The crossing',
      cards: [
        {
          _key: 'pier',
          kind: 'feature',
          eyebrow: '06:45',
          heading: 'The pier',
          body: 'Coffee and a folded map from the ticket office.',
          tone: 'mist',
        },
        {
          _key: 'island',
          kind: 'feature',
          eyebrow: '12:20',
          heading: 'The island',
          body: 'A picnic under the pines by a silent lighthouse.',
          tone: 'sand',
        },
        {
          _key: 'home',
          kind: 'feature',
          eyebrow: '19:10',
          heading: 'The return',
          body: 'A last look at the ridge from the stern.',
          tone: 'forest',
        },
      ],
    },
  ] satisfies Array<{
    kind: keyof typeof notes;
    _key: string;
    [key: string]: unknown;
  }>;
  // All links and assets are resolved locally for this read-only example.
  const content = createClient({
    url: 'https://fieldnotes.invalid',
    fetch: async () => {
      throw Error('Unexpected remote request');
    },
  }).content();
  const registry = compositionBlocks();
  const examples = await Promise.all(
    blocks.map(async (block) => {
      const definition = registry.find((item) => item.id === block.kind);
      if (!definition)
        throw Error('Missing block definition for ' + block.kind);
      const html = await renderSiteBlocks(
        content,
        { id: 'fieldnotes-example', revision: 1, data: { blocks: [block] } },
        'blocks',
        {
          anchorPrefix: 'block-',
          assetUrl: (id) => '/prints/' + id + '.svg',
          formAction: false,
        },
      );
      return { block, name: definition.name, html };
    }),
  );
  return (
    <div className="journal">
      <JournalHeader />
      <main className="journal-wrap fn-blocks">
        <header className="blocks-intro" id="block-index">
          <div>
            <p>Fieldnotes / Client SDK 1.1.1</p>
            <h1>A field guide to site blocks</h1>
            <p>
              Try all nine blocks in the default collection. Open the JSON
              beside each example to see exactly what the SDK rendered.
            </p>
            <Link href="/demo/edit">Edit a story and its nested lists</Link>
          </div>
          <nav aria-label="Jump to a block">
            {examples.map(({ block, name }) => (
              <Link key={block._key} href={'#example-' + block.kind}>
                {name}
              </Link>
            ))}
          </nav>
        </header>
        {examples.map(({ block, name, html }) => (
          <section
            className="block-study"
            id={'example-' + block.kind}
            key={block._key}
            aria-labelledby={'title-' + block.kind}
          >
            <div className="block-notes">
              <h2 id={'title-' + block.kind}>{name}</h2>
              {notes[block.kind].map((note) => (
                <p key={note}>{note}</p>
              ))}
              <details className="fn-inspector">
                <summary>Inspect {block.kind} JSON</summary>
                <pre>{JSON.stringify(block, null, 2)}</pre>
              </details>
              {block.kind === 'form' && (
                <p>
                  <Link href="/demo/forms">Build and test a form →</Link>
                </p>
              )}
              <Link href="#block-index">Back to the index</Link>
            </div>
            <BlockExample html={html} />
          </section>
        ))}
        <section className="blocks-recipe">
          <h2>Render the whole list</h2>
          <p>
            The examples above render one block at a time so each has room for
            its notes. On a real page, put the ordered array in{' '}
            <code>page.data.blocks</code>. The client reads the list in order
            and selects a renderer by <code>kind</code>. Each nested list has
            its own rules.
          </p>
          <details className="fn-inspector">
            <summary>See the model and rendering code</summary>
            <pre>{`import { compositionContainer, renderSiteBlocks, enhanceSiteBlocks } from '@supacms/client/blocks'
import '@supacms/client/blocks.css'

// Use this property in your page model (up to 12 blocks).
const properties = { blocks: compositionContainer() }

// On the server, pass your content client and published page.
const html = await renderSiteBlocks(content, page, 'blocks', {
  formAction: false, // Keep the example form disabled.
})

// In the browser, after the rendered markup is mounted:
const dispose = enhanceSiteBlocks(document)
// Call dispose() when the page unmounts.`}</pre>
          </details>
        </section>
        <details className="fn-inspector">
          <summary>Inspect the block data</summary>
          <pre>{JSON.stringify(blocks, null, 2)}</pre>
        </details>
        <div className="blocks-end">
          <Link href="/demo/edit">Try editing in Fieldnotes</Link>
          <Link href="/docs/studio">Build a page in Studio</Link>
        </div>
      </main>
      <JournalFooter />
    </div>
  );
}
