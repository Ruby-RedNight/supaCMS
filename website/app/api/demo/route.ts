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
  if (!request.headers.get('content-type')?.startsWith('application/json'))
    return Response.json(
      {
        error: {
          code: 'unsupported_media_type',
          message: 'Send application/json',
        },
      },
      { status: 415 },
    );
  const text = await request.text();
  if (text.length > 16000)
    return Response.json(
      {
        error: {
          code: 'body_too_large',
          message: 'Demo request exceeds 16 KB',
        },
      },
      { status: 413 },
    );
  let input: Record<string, unknown>;
  try {
    input = JSON.parse(text);
  } catch {
    return Response.json(
      { error: { code: 'invalid_json', message: 'Expected a JSON request' } },
      { status: 400 },
    );
  }
  if (
    !input ||
    typeof input !== 'object' ||
    typeof input.method !== 'string' ||
    typeof input.path !== 'string'
  )
    return Response.json(
      {
        error: {
          code: 'invalid_request',
          message: 'Provide method and path strings',
        },
      },
      { status: 400 },
    );
  const read =
    (input.method === 'GET' &&
      /^\/v1\/content(?:\/[a-zA-Z0-9_-]+)?$/.test(input.path)) ||
    (input.method === 'POST' &&
      ['/v1/content/query', '/v1/content/resolve'].includes(input.path));
  const edit =
    (input.method === 'PATCH' &&
      /^\/v1\/entries\/[a-zA-Z0-9_-]+$/.test(input.path)) ||
    (['POST', 'PUT', 'GET'].includes(input.method) &&
      (/^\/v1\/entries(?:\/[a-zA-Z0-9_-]+(?:\/publish)?)?$/.test(input.path) ||
        input.path === '/v1/query' ||
        /^\/v1\/changesets(?:\/[a-zA-Z0-9_-]+(?:\/review|\/commit)?)?$/.test(
          input.path,
        ) ||
        input.path === '/v1/agent/context' ||
        /^\/v1\/models\/[a-zA-Z0-9_-]+\/contract$/.test(input.path)));
  if (!read && !edit)
    return Response.json(
      {
        error: {
          code: 'playground_operation',
          message:
            'Use public reads or scoped entry operations in this playground',
        },
      },
      { status: 422 },
    );
  const token = (await cookies()).get('supacms_playground')?.value;
  if (edit && !token)
    return Response.json(
      {
        error: {
          code: 'workspace_required',
          message: 'Start a live workspace first',
        },
      },
      { status: 401 },
    );
  try {
    const r = await requestCMS(connection(), input.path, {
      method: input.method,
      body: input.body,
      token: edit ? token : undefined,
      idempotencyKey:
        typeof input.idempotency_key === 'string'
          ? input.idempotency_key
          : undefined,
    });
    return new Response(await r.text(), {
      status: r.status,
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
        'X-CMS-Source': 'live-api',
      },
    });
  } catch {
    return Response.json(
      {
        error: {
          code: 'cms_unavailable',
          message:
            'The local CMS API is unavailable. Start the dogfood stack; no simulation or snapshot was used.',
        },
      },
      { status: 503 },
    );
  }
}
