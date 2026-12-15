import Link from '@/components/site-link';
import { DocsShell } from '@/components/docs/shell';
import { sampleMode } from '@/lib/cms';
import { Playground } from '@/components/docs/playground';
export const dynamic = 'force-dynamic';
export const metadata = {
  title: 'Live API playground — supaCMS',
  description:
    'Query published content and create, edit, and publish real CMS drafts.',
};
export default function Page() {
  if (sampleMode())
    return (
      <DocsShell>
        <div className="docs-heading">
          <p className="eyebrow">PLAYGROUND</p>
          <h1>Try a local project.</h1>
          <p>
            Try the <Link href="/#try">browser simulation</Link> without an
            account. Launch Studio for editable sample content and a private
            database on your computer.
          </p>
          <div className="docs-actions">
            <Link href="/docs/studio" className="button primary">
              Set up Studio
            </Link>
            <Link href="/demo/blocks" className="button">
              Explore blocks
            </Link>
          </div>
        </div>
      </DocsShell>
    );
  return (
    <DocsShell>
      <div className="docs-heading">
        <p className="eyebrow">DOGFOOD / LIVE API</p>
        <h1>
          Make the request.
          <br />
          See what changes.
        </h1>
        <p>
          Query Fieldnotes, resolve internal links, or create a scoped workspace
          and take a real document from draft to publication.
        </p>
      </div>
      <Playground />
    </DocsShell>
  );
}
