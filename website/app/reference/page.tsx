import Link from '@/components/site-link';
import { DocsShell } from '@/components/docs/shell';
import { ApiReference } from '@/components/docs/api-reference';
export const metadata = {
  title: 'API reference — supaCMS',
  description:
    'Search every supaCMS operation, inspect request and response schemas, and copy requests.',
};
export default function Reference() {
  return (
    <DocsShell>
      <div className="docs-heading">
        <p className="eyebrow">THE CONTRACT / OPENAPI 3.1</p>
        <h1>
          Every endpoint.
          <br />
          One source of truth.
        </h1>
        <p>
          Search the implemented API. Inspect required fields, scopes, nested
          schemas, and responses. Examples target your CMS_URL.
        </p>
        <Link href="/openapi.json">OpenAPI JSON ↗</Link>
        {' · '}
        <Link href="/api-index.md">Compact API index (Markdown) ↗</Link>
      </div>
      <ApiReference />
    </DocsShell>
  );
}
