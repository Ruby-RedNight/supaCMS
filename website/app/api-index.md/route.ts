import { operations } from '@/lib/docs/reference';
export function GET() {
  const lines = operations.map((op) =>
    [
      op.method,
      op.path,
      op['x-required-scope'] ? '[' + op['x-required-scope'] + ']' : '',
      op.summary,
    ]
      .filter(Boolean)
      .join(' '),
  );
  return new Response(
    [
      '# supaCMS API',
      'Discovery only. Check /openapi.json for authentication, parameters, request bodies and responses. Start with GET /v1/agent/context.',
      '',
      '- ' + lines.join('\n- '),
      '',
    ].join('\n'),
    { headers: { 'Content-Type': 'text/markdown; charset=utf-8' } },
  );
}
