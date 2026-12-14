// Original landscape prints for the disposable demo's media library.
export const prints = [
  ['Morning pass', '#e0e8de', '#fdb66c', '#789a98', '#214d49', '#0b342e'],
  ['Copper bay', '#ffe5ba', '#fff2d2', '#e69b78', '#b9513f', '#5c3040'],
  ['After dusk', '#a0a5cc', '#ffeac5', '#737ba6', '#344c78', '#15274e'],
].map(([name, sky, sun, far, near, front], i) => {
  const ridge = (y: number, seed: number) =>
    Array.from({ length: 121 }, (_, x) => {
      const a = x / 120;
      return [
        x * 10,
        Math.round(
          y +
            65 * Math.sin(a * 8 + seed) +
            29 * Math.cos(a * 19 + seed) +
            10 * Math.sin(x * 19) +
            7 * Math.cos(x * 3),
        ),
      ].join(',');
    }).join(' ');
  const art = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 600">
 <rect width="1200" height="600" fill="${sky}"/><circle cx="${790 - 195 * i}" cy="180" r="87" fill="${sun}"/>
 ${[far, near, front].map((c, j) => `<polygon fill="${c}" points="0,600 ${ridge(235 + j * 92, i * 2 + j * 3.5)} 1200,600"/>`).join('')}
 <path fill="${near}" d="M0 510H1200V600H0z"/>
 ${Array.from({ length: 17 }, (_, n) => `<ellipse cx="${790 - 195 * i + 28 * Math.sin(n * 27)}" cy="${512 + n * 5}" rx="${62 - n * 3}" ry="1.3" fill="${sun}" opacity=".7"/>`).join('')}
 </svg>`;
  return { name, id: 'ridge-view-' + i, blob: new Blob([art], { type: 'image/svg+xml' }) };
});
export const siteExamples = [
  {
    _key: 'journal-links',
    kind: 'navigation',
    label: 'Explore Ridgeline',
    items: [
      {
        _key: 'home',
        kind: 'link',
        label: 'Journal',
        href: { _type: 'link', kind: 'internal', entry: 'story-0' },
      },
      {
        _key: 'guides',
        kind: 'submenu',
        label: 'Field guides',
        links: [
          {
            _key: 'trees',
            kind: 'link',
            label: 'Cedar forest',
            href: { _type: 'link', kind: 'internal', entry: 'story-3' },
          },
          {
            _key: 'north',
            kind: 'link',
            label: 'Notes from the north',
            href: { _type: 'link', kind: 'internal', entry: 'story-4' },
          },
        ],
      },
      { _key: 'contact', kind: 'link', label: 'Get in touch', href: '#block-contact' },
    ],
  },
  {
    _key: 'gallery',
    kind: 'carousel',
    heading: 'A day on the water',
    slides: prints.map(({ id, name }) => ({
      _key: id,
      kind: 'slide',
      image: id,
      caption: name,
      alt: name + ' — layered mountain ridges reflected in the lake',
    })),
  },
  {
    _key: 'tips',
    kind: 'faq',
    heading: 'Planning your visit',
    questions: [
      {
        _key: 'start',
        kind: 'question',
        question: 'Where does the trail start?',
        answer: 'Follow the wooden signs from the north ferry landing to the forest edge.',
      },
      {
        _key: 'time',
        kind: 'question',
        question: 'How long is the walk?',
        answer: 'Allow three hours for the return trip and a stop at the lookout.',
      },
    ],
  },
  {
    _key: 'contact',
    kind: 'form',
    heading: 'Ask a trail guide',
    submitLabel: 'Send question',
    success: 'Thank you. Your question is in the trail guide inbox.',
    fields: [
      {
        _key: 'email',
        kind: 'input',
        type: 'email',
        autocomplete: 'email',
        label: 'Email address',
        required: true,
        hint: 'We’ll use this to reply.',
      },
      {
        _key: 'message',
        kind: 'input',
        type: 'textarea',
        label: 'Your question',
        required: true,
      },
    ],
  },
  {
    _key: 'more',
    kind: 'cta',
    heading: 'Keep exploring',
    body: 'Follow the coast on our next walk.',
    label: 'Read the story',
    href: { _type: 'link', kind: 'internal', entry: 'story-1' },
  },
];

export const weekendGuide = {
  title: 'A weekend at Ridge Lake',
  cover: 'Alpine lake',
  category: 'Field guide',
  author: 'maya-chen',
  summary: 'Two walks from the same lakeside cabin, with time for a swim between them.',
  body: 'Pick up the cabin key at the ferry landing on Friday evening. The footpath starts behind the boathouse. Follow the white markers along the shore until you reach a row of green doors. The last one is yours.',
  composition: [
    {
      _key: 'itinerary',
      kind: 'grid',
      heading: 'Two days by the water',
      count: 2,
      cards: [
        {
          _key: 'bluff',
          kind: 'feature',
          eyebrow: 'Saturday · 6 miles',
          heading: 'The basalt bluff',
          body: 'Take the switchbacks behind the cabin to the old lookout. From the bench you can trace the ferry route all the way back to town.',
          tone: 'forest',
        },
        {
          _key: 'inlet',
          kind: 'feature',
          eyebrow: 'Sunday · 2 miles',
          heading: 'The inlet boardwalk',
          body: 'Leave your bags at the landing and walk out to the bird hide. Look for the heron fishing in the reeds before the noon ferry.',
        },
      ],
    },
    {
      _key: 'kit',
      kind: 'product-grid',
      heading: 'What to bring',
      products: ['summit-pack', 'ridge-flask', 'coast-shell'],
      count: 3,
    },
    {
      _key: 'writer',
      kind: 'cta',
      heading: 'Your guide to Ridge Lake',
      body: 'Maya Chen has spent ten summers mapping the paths around the lake.',
      label: 'Meet Maya',
      href: { _type: 'link', kind: 'internal', entry: 'maya-chen' },
    },
  ],
};
