'use client';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
const samples = {
  http: `POST /v1/content/query

{
  "model": "journal-article",
  "where": { "path": "/category",
    "op": "eq", "value": "Architecture" },
  "expand": 1,
  "include": ["/related", "/reading_note"]
}

// Response: items, included entries, resolved links.
// Published content only. No management token.`,
  typescript: `await cms.request('patch', '/v1/entries/{id}', {
  path: { id: 'my-story' },
  body: {
    expected_revision: 4,
    operations: [{ op: 'set', path: '/next', value: {
      _type: 'link', kind: 'internal',
      entry: 'another-story'
    }}]
  },
  idempotencyKey: 'story-next-link-1'
});
// The entry ID stays stable when its URL changes.`,
  mcp: `// Tool: create_content_article
// The input schema comes from your article model.
{
  "body": {
    "id": "new-story",
    "data": { "title": "A fresh perspective." }
  },
  "idempotency_key": "new-story-create-1"
}
// Schema validation, scopes and field grants apply.
// Publishing is a separate operation.`,
};
export function ApiExamples() {
  return (
    <Tabs defaultValue="http" className="api-examples">
      <TabsList variant="line" aria-label="API client examples">
        <TabsTrigger value="http">HTTP</TabsTrigger>
        <TabsTrigger value="typescript">TypeScript</TabsTrigger>
        <TabsTrigger value="mcp">MCP</TabsTrigger>
      </TabsList>
      {Object.entries(samples).map(([id, code]) => (
        <TabsContent key={id} value={id}>
          <pre>
            <code>{code}</code>
          </pre>
        </TabsContent>
      ))}
    </Tabs>
  );
}
