import { getWebsite } from '@/lib/cms';
export const dynamic = 'force-dynamic';
export async function GET() {
  const { guides, features } = await getWebsite();
  return new Response(
    '# supaCMS 1.1.1 API documentation\n\n' +
      [...guides, ...features]
        .map((g: any) => `# ${g.title}\n\n${g.summary ?? g.text}\n\n${g.body}`)
        .join('\n\n---\n\n'),
    {
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store',
      },
    },
  );
}
