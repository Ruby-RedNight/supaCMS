import type { PageRow, Section } from '@supacms/client/blocks';
export {
  kinds,
  tones,
  sharedSectionsModel,
  layoutSchema,
  isSharedField,
  isLayout,
  safeHref,
  badLink,
  type PageRow,
  type Section,
  type LinkedSection,
} from '@supacms/client/blocks';
export const sampleLayout: PageRow[] = [
  {
    _key: 'ridge-quote',
    kind: 'quote',
    tone: 'sand',
    body: 'The ridge looks narrow from a distance. Up close, it feels like a whole country.',
    heading: 'Maya Chen',
  },
  { _key: 'ridge-notes', kind: 'shared', reference: 'shared-trail' },
];
export const sampleSharedSection: { title: string; section: Section } = {
  title: 'Trail notes',
  section: {
    _key: 'ridge-notes',
    kind: 'callout',
    tone: 'pine',
    heading: 'Trail notes',
    body: 'The eastern path catches the first light. Allow two hours for the climb.',
  },
};
