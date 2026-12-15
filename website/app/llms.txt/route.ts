import { getWebsite } from '@/lib/cms';
export const dynamic = 'force-dynamic';
export async function GET() {
  const { guides, features } = await getWebsite();
  return new Response(
    '# supaCMS\n\nsupaCMS is the editorial layer for Supabase. Developer preview 1.1.1 includes Studio, site blocks and selective proposal review. Start with authenticated GET /v1/agent/context, then discover model contracts and propose changes.\n\n- [Compact API index](/api-index.md)\n- [Fieldnotes in Markdown](/content/published.md)\n- [OpenAPI 3.1](/openapi.json)\n- [Complete documentation](/llms-full.txt)\n- [Site blocks](/demo/blocks)\n- [Source](/downloads/supacms-source.tar.gz)\n- [Client SDK](/downloads/supacms-client-1.1.1.tgz)\n- [MCP](/downloads/supacms-mcp-1.1.1.tgz)\n- [Agent kit](/downloads/supacms-agent-kit.tar.gz)\n\n' +
      guides
        .map(
          (g: { title: string; slug: string; summary: string }) =>
            `- [${g.title}](/docs-text/${g.slug}.md): ${g.summary}`,
        )
        .join('\n') +
      '\n\n' +
      features
        .map(
          (f: { title: string; route: string; text: string }) =>
            `- [${f.title}](${f.route}): ${f.text}`,
        )
        .join('\n'),
    {
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store',
      },
    },
  );
}
