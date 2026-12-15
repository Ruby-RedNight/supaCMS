import { getWebsite } from '@/lib/cms';
export const dynamic = 'force-dynamic';
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ file: string }> },
) {
  const { file } = await params;
  const { guides } = await getWebsite();
  const guide = guides.find((g: any) => g.slug + '.md' === file);
  return new Response(
    guide
      ? `# ${guide.title}\n\n${guide.summary}\n\n${guide.body}`
      : 'Not found',
    {
      status: guide ? 200 : 404,
      headers: {
        'Content-Type': 'text/markdown; charset=utf-8',
        'Cache-Control': 'no-store',
      },
    },
  );
}
