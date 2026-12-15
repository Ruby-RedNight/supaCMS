import { JournalHeader, JournalFooter } from '@/components/journal';
import Link from '@/components/site-link';
import { FormWorkshop } from '@/components/form-workshop';
import './forms.css';
export const metadata = { title: 'Fieldnotes · Form workshop' };
export default function Forms() {
  return (
    <div className="journal">
      <JournalHeader />
      <main className="journal-wrap fn-library workshop">
        <p className="mono-label">FIELDNOTES / CLIENT SDK · SOURCE PREVIEW</p>
        <h1>Build a field survey.</h1>
        <p className="fn-deck">
          Change a question, add a field or reorder the list. Try the survey and
          inspect the answers. Use sample data only. Nothing leaves this tab.
        </p>
        <FormWorkshop />
        <section className="fn-reading">
          <h2>What happens on a connected site?</h2>
          <p>
            The browser sends each answer under its field key. The form handler
            reloads the published page and checks the revision. If the form
            changed while a reader was typing, the reader must refresh before
            submitting.
          </p>
          <p>
            The server uses the published labels, required flags and choices to
            validate answers. A scoped writer saves accepted responses as
            private drafts in <code>form-submissions</code>. This workshop stops
            at validation.
          </p>
          <p>
            Dropdown, radio, date and number fields are available in the
            repository source. The 1.1.1 download supports text, email,
            telephone, long text and checkbox fields.
          </p>
          <Link href="/demo/blocks#example-form">
            See the released form block →
          </Link>
        </section>
      </main>
      <JournalFooter />
    </div>
  );
}
