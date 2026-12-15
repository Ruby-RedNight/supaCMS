import { cookies } from 'next/headers';
import { connection } from '@/lib/cms';
import { requestCMS } from '@/lib/cms-client';
import { sampleMode } from '@/lib/cms';
export async function POST(request: Request) {
  if (sampleMode())
    return Response.json(
      { error: { message: 'Read-only release edition' } },
      { status: 503 },
    );
  try {
    const r = await requestCMS(connection(), '/_dogfood/session', {
      method: 'POST',
      body: {},
    });
    const result = (await r.json()) as { token: string; entry: string };
    if (!r.ok) return Response.json(result, { status: r.status });
    (await cookies()).set('supacms_playground', result.token, {
      httpOnly: true,
      secure: new URL(request.url).protocol === 'https:',
      sameSite: 'strict',
      maxAge: 3600,
      path: '/api',
    });
    return Response.json(
      { entry: result.entry, expires_in: 3600 },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch {
    return Response.json(
      {
        error: {
          code: 'cms_unavailable',
          message: 'The live CMS could not create a workspace',
        },
      },
      { status: 503 },
    );
  }
}
