import {
  validText,
  internalPath,
  type ContentLink,
  type TextBlock,
} from './content-links.ts';
export type Block =
  | { type: 'paragraph' | 'heading'; text: string }
  | { type: 'quote'; text: string; attribution: string }
  | { type: 'callout'; title: string; text: string }
  | { type: 'flow'; steps: string[] }
  | { type: 'code'; language: string; caption: string; code: string }
  | { type: 'comparison'; title: string; before: string; after: string };
export type Author = {
  name: string;
  role: string;
  initials: string;
  bio?: string;
  route?: string;
};
export type Collection = {
  title: string;
  description: string;
  route: string;
  articles: string[];
};
export type Article = {
  slug: string;
  route?: string;
  related?: ContentLink[];
  reading_note?: TextBlock[];
  title: string;
  summary: string;
  category: 'Architecture' | 'Workflow' | 'Engineering';
  date: string;
  read_minutes: number;
  number: string;
  author: string;
  body: { blocks: Block[] };
};
export type Journal = {
  name: string;
  tagline: string;
  description: string;
  issue: string;
  featured: string;
};
export type RecordEntry<T> = {
  entry_id: string;
  revision: number;
  model_id: string;
  model_version: number;
  data: T;
  created_at: string;
};
export type Snapshot = {
  generated_at: string;
  source: string;
  mode: string;
  records: RecordEntry<unknown>[];
};
const text = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0;
const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
export function validateBlock(value: unknown): value is Block {
  if (!object(value)) return false;
  if (value.type === 'paragraph' || value.type === 'heading')
    return text(value.text);
  if (value.type === 'quote')
    return text(value.text) && text(value.attribution);
  if (value.type === 'callout') return text(value.title) && text(value.text);
  if (value.type === 'code')
    return [value.language, value.caption, value.code].every(text);
  if (value.type === 'comparison')
    return [value.title, value.before, value.after].every(text);
  if (value.type === 'flow')
    return (
      Array.isArray(value.steps) &&
      value.steps.length >= 2 &&
      value.steps.length <= 5 &&
      value.steps.every(text)
    );
  return false;
}
export function readPublication(input: unknown) {
  if (
    !object(input) ||
    !Array.isArray(input.records) ||
    !text(input.generated_at) ||
    !Number.isFinite(Date.parse(input.generated_at))
  )
    throw new Error('Invalid publication snapshot');
  const records = input.records as RecordEntry<unknown>[];
  const ids = new Set<string>();
  for (const record of records) {
    if (
      !object(record) ||
      !text(record.entry_id) ||
      ids.has(record.entry_id) ||
      !Number.isSafeInteger(record.revision) ||
      record.revision < 1 ||
      !object(record.data)
    )
      throw new Error('Invalid or duplicate CMS record');
    ids.add(record.entry_id);
  }
  const authors = records.filter(
    (r) => r.model_id === 'journal-author',
  ) as RecordEntry<Author>[];
  if (
    authors.some(
      (r) =>
        ![r.data.name, r.data.role, r.data.initials].every(text) ||
        (r.data.route !== undefined &&
          !/^\/demo\/authors\/[a-z0-9-]+$/.test(r.data.route)) ||
        (r.data.bio !== undefined && !text(r.data.bio)),
    )
  )
    throw new Error('Invalid author');
  const articles = records.filter(
    (r) => r.model_id === 'journal-article',
  ) as RecordEntry<Article>[];
  const slugs = new Set<string>();
  const routes = new Set<string>();
  for (const r of articles) {
    const a = r.data;
    if (
      (a.route !== undefined && !internalPath(a.route)) ||
      (a.reading_note !== undefined && !validText(a.reading_note)) ||
      (a.related !== undefined &&
        (!Array.isArray(a.related) ||
          a.related.some(
            (link) =>
              !link ||
              link.kind !== 'internal' ||
              typeof link.entry !== 'string' ||
              !articles.some((target) => target.entry_id === link.entry),
          ))) ||
      !text(a.slug) ||
      !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(a.slug) ||
      slugs.has(a.slug) ||
      routes.has(a.route ?? `/demo/${a.slug}`) ||
      ![a.title, a.summary, a.number].every(text) ||
      !['Architecture', 'Workflow', 'Engineering'].includes(a.category) ||
      !Number.isSafeInteger(a.read_minutes) ||
      a.read_minutes < 1 ||
      !/^\d{4}-\d{2}-\d{2}$/.test(a.date) ||
      !Number.isFinite(Date.parse(a.date)) ||
      !authors.some((author) => author.entry_id === a.author) ||
      !a.body ||
      !Array.isArray(a.body.blocks) ||
      !a.body.blocks.length ||
      !a.body.blocks.every(validateBlock)
    )
      throw new Error('Invalid article or unresolved author');
    slugs.add(a.slug);
    routes.add(a.route ?? `/demo/${a.slug}`);
  }
  const homes = records.filter(
    (r) => r.model_id === 'journal-site',
  ) as RecordEntry<Journal>[];
  if (
    homes.length !== 1 ||
    ![
      homes[0].data.name,
      homes[0].data.tagline,
      homes[0].data.description,
      homes[0].data.issue,
    ].every(text) ||
    !articles.some((a) => a.entry_id === homes[0].data.featured)
  )
    throw new Error('Homepage must reference a published article');
  const collections = records.filter(
    (r) => r.model_id === 'journal-collection',
  ) as RecordEntry<Collection>[];
  for (const c of collections)
    if (
      ![c.data.title, c.data.description].every(text) ||
      !/^\/demo\/collections\/[a-z0-9-]+$/.test(c.data.route) ||
      !Array.isArray(c.data.articles) ||
      !c.data.articles.length ||
      new Set(c.data.articles).size !== c.data.articles.length ||
      c.data.articles.some((id) => !articles.some((a) => a.entry_id === id))
    )
      throw new Error('Invalid collection or unresolved article');
  return {
    collections,
    generatedAt: input.generated_at,
    home: homes[0],
    articles: articles.sort((a, b) =>
      a.data.number.localeCompare(b.data.number),
    ),
    authors,
    recordCount: records.length,
  };
}
export function displayDate(value: string) {
  return new Intl.DateTimeFormat('en-US', {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${value}T00:00:00Z`));
}
