import type { APIRoute } from 'astro';
import { createClient } from '@supacms/client';
import { createSiteFormHandler } from '@supacms/client/server';
import { cmsUrl, origin } from '../../lib/cms';

export const POST: APIRoute = ({ request }) => {
  const token = process.env.FIELDNOTES_FORM_TOKEN;
  if (!token) return new Response('Forms unavailable', { status: 503 });
  return createSiteFormHandler(createClient({ url: cmsUrl, token }), {
    origin,
    fields: { 'fn-story': ['components'] },
  })(request);
};
