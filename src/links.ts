import { ApiError } from './errors.js';
import { id, object, fields } from './validation.js';

export type ContentLink =
  | { _type: 'link'; kind: 'internal'; entry: string; fragment?: string }
  | { _type: 'link'; kind: 'external'; href: string };

export function safeUrl(input: unknown) {
  if (typeof input !== 'string' || input.length > 2048 || /[\s\u0000-\u001f\u007f]/u.test(input)) {
    throw new ApiError(422, 'invalid_url', 'Link must be a valid absolute URL without whitespace');
  }
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw new ApiError(422, 'invalid_url', 'Use an absolute HTTP(S), mailto, or tel link');
  }
  if (
    !['http:', 'https:', 'mailto:', 'tel:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    (!url.pathname && ['mailto:', 'tel:'].includes(url.protocol))
  ) {
    throw new ApiError(422, 'invalid_url', 'Unsafe URL scheme or embedded credentials');
  }
  return url.href;
}

export function routePath(input: unknown) {
  if (
    typeof input !== 'string' ||
    input.length > 512 ||
    !input.startsWith('/') ||
    input.startsWith('//') ||
    /[?#\\\s\u0000-\u001f]/u.test(input)
  ) {
    throw new ApiError(
      422,
      'invalid_route',
      'Use an absolute site path without a query or fragment',
    );
  }
  let decoded: string;
  try {
    decoded = decodeURIComponent(input);
  } catch {
    throw new ApiError(422, 'invalid_route', 'Invalid URL encoding');
  }
  if (
    decoded.split('/').some(p => p === '.' || p === '..') ||
    /[?#\\\u0000-\u0020]/u.test(decoded) ||
    decoded.startsWith('//')
  ) {
    throw new ApiError(422, 'invalid_route', 'Unsafe route path');
  }
  return input === '/' ? input : input.replace(/\/+$/, '');
}

export function validateLink(input: unknown): ContentLink {
  const link = object(input);
  if (link._type !== 'link') {
    throw new ApiError(422, 'invalid_link', 'Link must have _type:link');
  }
  if (link.kind === 'external') {
    fields(link, ['_type', 'kind', 'href', '_key']);
    safeUrl(link.href);
    return link as ContentLink;
  }
  if (link.kind === 'internal') {
    fields(link, ['_type', 'kind', 'entry', 'fragment', '_key']);
    id(link.entry);
    if (
      link.fragment !== undefined &&
      (typeof link.fragment !== 'string' ||
        !link.fragment ||
        link.fragment.length > 200 ||
        /[#\s\u0000-\u001f]/u.test(link.fragment))
    ) {
      throw new ApiError(422, 'invalid_fragment', 'Use an anchor name without # or whitespace');
    }
    return link as ContentLink;
  }
  throw new ApiError(422, 'invalid_link', 'Use an internal entry link or an external URL');
}

export const linkSchema = {
  type: 'object',
  'x-cms-link': true,
  oneOf: [
    {
      type: 'object',
      properties: {
        _type: { const: 'link' },
        _key: { type: 'string' },
        kind: { const: 'internal' },
        entry: { type: 'string' },
        fragment: { type: 'string' },
      },
      required: ['_type', 'kind', 'entry'],
      additionalProperties: false,
    },
    {
      type: 'object',
      properties: {
        _type: { const: 'link' },
        _key: { type: 'string' },
        kind: { const: 'external' },
        href: { type: 'string' },
      },
      required: ['_type', 'kind', 'href'],
      additionalProperties: false,
    },
  ],
};
