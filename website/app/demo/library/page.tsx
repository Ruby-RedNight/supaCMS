import { sampleStories } from '@/lib/edition';
import { Archive } from '@/components/archive';
import { cmsJSON, sampleMode } from '@/lib/cms';
import { journalQuery } from '@/lib/journal-query';
import { JournalHeader, JournalFooter } from '@/components/journal';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'The archive — Fieldnotes' };
export default async function Library({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const raw = await searchParams;
  const value = (k: string) =>
    typeof raw[k] === 'string' ? (raw[k] as string) : '';
  const q = value('q').slice(0, 150),
    category = value('category');
  const query = journalQuery({ q, category, after: value('after') });
  let result:
      | (ReturnType<typeof sampleStories> & { next_cursor?: string })
      | undefined,
    error = false;
  try {
    result = sampleMode()
      ? sampleStories({})
      : await cmsJSON<
          ReturnType<typeof sampleStories> & { next_cursor?: string }
        >('/v1/content/query', query);
  } catch {
    error = true;
  }
  return (
    <div className="journal">
      <JournalHeader />
      <main className="journal-wrap fn-library">
        <p className="mono-label">THE ARCHIVE</p>
        <h1>A good place to get curious.</h1>
        <Archive
          initialQ={q}
          initialCategory={category}
          initialResult={result}
          error={error}
          sample={sampleMode()}
          after={value('after')}
        />
      </main>
      <JournalFooter />
    </div>
  );
}
