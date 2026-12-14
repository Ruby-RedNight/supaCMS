import { CMSApiError, type SupaCMS } from './sdk.js';
import { FormInputError, readSiteForm, submitSiteForm } from './site-blocks.js';

/** Mount on a same-origin POST route, using only a submission-scoped writer. */
export function createSiteFormHandler(
  writer: SupaCMS,
  options: {
    origin: string;
    /** Public model IDs mapped to the containers allowed to collect submissions. */
    fields: Readonly<Record<string, readonly string[]>>;
  },
) {
  const { origin } = options;
  if (
    !options.fields ||
    !Object.values(options.fields).every(
      list => Array.isArray(list) && list.every(field => typeof field === 'string'),
    )
  )
    throw Error('Specify allowed form fields per public model');
  if (new URL(origin).origin !== origin || !/^https?:/.test(origin))
    throw Error('Expected an HTTP(S) site origin');
  return async (request: Request): Promise<Response> => {
    function reply(status: number, message: string) {
      const json = request.headers.get('Accept')?.includes('application/json');
      return new Response(
        json ? JSON.stringify(status === 200 ? { message } : { error: message }) : message,
        {
          status,
          headers: {
            'Cache-Control': 'no-store',
            'Content-Type': json ? 'application/json' : 'text/plain; charset=utf-8',
            'X-Content-Type-Options': 'nosniff',
            ...(status === 405 ? { Allow: 'POST' } : {}),
          },
        },
      );
    }
    if (request.method !== 'POST') return reply(405, 'POST required.');
    if (request.headers.get('Origin') !== origin) return reply(403, 'Unexpected origin.');
    if (
      request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !==
      'application/x-www-form-urlencoded'
    )
      return reply(415, 'Expected a URL-encoded form.');
    const reader = request.body?.getReader();
    if (!reader) return reply(400, 'Missing form.');
    try {
      const decoder = new TextDecoder();
      let bytes = 0,
        text = '';
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > 1024 * 1024) {
          await reader.cancel();
          return reply(413, 'Form too large.');
        }
        text += decoder.decode(value, { stream: true });
      }
      const values = new URLSearchParams(text + decoder.decode());
      const page = values.get('page'),
        field = values.get('field');
      if (
        !page ||
        !field ||
        values.getAll('page').length !== 1 ||
        values.getAll('field').length !== 1 ||
        !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/.test(page)
      )
        return reply(400, 'Invalid target.');
      values.delete('page');
      values.delete('field');
      // Never put a reusable retry key in shared or statically generated HTML.
      if (!values.has('key')) values.set('key', crypto.randomUUID());
      const { block, revision, key, answers } = readSiteForm(values);
      if (!/^[a-zA-Z0-9_-]{1,100}$/.test(key)) return reply(400, 'Invalid submission key.');
      const receipt = await submitSiteForm(
        writer,
        { page, field, block, revision },
        answers,
        'form-' + key,
        options.fields,
      );
      return reply(200, receipt.message);
    } catch (e) {
      if (e instanceof FormInputError) return reply(422, e.message);
      if (e instanceof CMSApiError && e.status === 404) return reply(404, 'Form unavailable.');
      if (e instanceof CMSApiError && e.status === 409) return reply(409, 'Submission conflict.');
      return reply(500, 'Could not save your response.');
    } finally {
      reader.releaseLock();
    }
  };
}
