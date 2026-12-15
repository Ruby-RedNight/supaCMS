import { JournalHeader, JournalFooter } from '@/components/journal';
import { DispatchEditor } from '@/components/dispatch-editor';
import Link from '@/components/site-link';
import './edit.css';
export const metadata = { title: 'Edit a dispatch in place · Fieldnotes' };
export default function EditDispatch() {
  return (
    <div className="journal">
      <JournalHeader />
      <main className="journal-wrap dispatch">
        <div className="dispatch-intro">
          <div>
            <p className="mono-label">FIELDNOTES / IN-CONTEXT EDITING</p>
            <h1>Edit this dispatch.</h1>
          </div>
          <p>
            Click any line to rewrite it. Move the quote above the print, then
            try sorting the observations inside the field log. Changes stay in
            this tab until you reload.
          </p>
        </div>
        <DispatchEditor />
        <div className="dispatch-help">
          <h2>How this maps to Studio</h2>
          <p>
            This sandbox pairs a custom React view with the client’s{' '}
            <code>blockContainer</code> schema. Every editable line carries an
            entry ID and a field path. Paths start at the entry’s data. For
            example, <code>/blocks/0/text</code> points to the first block’s
            text. The key travels with the block.
          </p>
          <p>
            Here, draft changes live in memory. On a connected site, the preview
            session authorizes edits and the save handler checks the expected
            revision. Review and publication happen separately.
          </p>
          <Link href="/demo#desk">Try review and publication →</Link>{' '}
          <Link href="/demo/blocks">Explore the block library →</Link>
        </div>
      </main>
      <JournalFooter />
    </div>
  );
}
