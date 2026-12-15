import type {
  Article,
  Author,
  Block,
  Collection,
  Journal,
} from './content-model.ts';
import type { ContentLink } from './content-links.ts';

function blockText(b: Block) {
  switch (b.type) {
    case 'paragraph':
      return b.text;
    case 'heading':
      return '## ' + b.text;
    case 'flow':
      return b.steps.map((s, i) => i + 1 + '. ' + s).join('\n');
    case 'quote':
      return '> ' + b.text + ' — ' + b.attribution;
    case 'callout':
      return '**' + b.title + '** ' + b.text;
    case 'comparison':
      return (
        '## ' + b.title + '\n\nBefore: ' + b.before + '\n\nAfter: ' + b.after
      );
    case 'code': {
      const fence = '~'.repeat(
        Math.max(
          3,
          ...Array.from(b.code.matchAll(/~+/g), (m) => m[0].length + 1),
        ),
      );
      return [b.caption, fence + b.language, b.code, fence].join('\n');
    }
  }
}
type Entry = {
  entry_id: string;
  model_id: string;
  revision: number;
  data: unknown;
};
function destination(link: ContentLink) {
  return link.kind === 'internal'
    ? '/content/' +
        link.entry +
        '.md' +
        (link.fragment ? '#' + link.fragment : '')
    : link.href;
}
function recordText(record: Entry) {
  const { entry_id, revision, model_id, data } = record;
  const meta = entry_id + ' · ' + model_id + ' · rev ' + revision;
  switch (model_id) {
    case 'journal-article': {
      const a = data as Article;
      const notes = a.reading_note?.map((b) =>
        b.children
          .map((s) => {
            const link = b.markDefs.find(
              (m) => m._key && s.marks.includes(m._key),
            );
            return link
              ? '[' + s.text + '](' + destination(link) + ')'
              : s.text;
          })
          .join(''),
      );
      return [
        '# ' + a.title,
        meta,
        [a.date, a.author, a.category, a.route].filter(Boolean).join(' · '),
        a.summary,
        ...a.body.blocks.map(blockText),
        ...(notes ?? []),
        a.related?.length
          ? 'Related: ' + a.related.map(destination).join(', ')
          : '',
      ]
        .filter(Boolean)
        .join('\n\n');
    }
    case 'journal-site': {
      const j = data as Journal;
      return [
        '# ' + j.name,
        meta,
        j.issue,
        j.tagline,
        j.description,
        'Featured: ' + j.featured,
      ].join('\n\n');
    }
    case 'journal-author': {
      const a = data as Author;
      return ['# ' + a.name, meta, a.role, a.bio].filter(Boolean).join('\n\n');
    }
    case 'journal-collection': {
      const c = data as Collection;
      return [
        '# ' + c.title,
        meta,
        c.description,
        ...c.articles.map((id) => '- /content/' + id + '.md'),
      ].join('\n');
    }
    case 'slideshow': {
      const d = data as {
        title: string;
        description: string;
        slides: { title: string; body: string }[];
      };
      return [
        '# ' + d.title,
        meta,
        d.description,
        ...d.slides.map((s) => '## ' + s.title + '\n\n' + s.body),
      ].join('\n\n');
    }
    default:
      return meta + '\n\n' + JSON.stringify(data);
  }
}
export function compactMarkdown(input: Entry | { records: Entry[] }) {
  return (
    ('records' in input ? input.records : [input])
      .map(recordText)
      .join('\n\n---\n\n') + '\n'
  );
}
