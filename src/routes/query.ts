import type { RouteKit } from '../router.js';
import { DELIVERY, deliveryCaller } from '../router.js';
import { previewMetadata, previewSession, sessionContext } from '../preview.js';
import { deliveryContext, queryContent, resolveRoute } from '../query.js';
import { json, text } from '../utils.js';

export function registerQuery({ query, paths }: RouteKit) {
  const properties = {
    model: text,
    where: json,
    search: text,
    select: { type: 'array', items: text },
    order: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          path: text,
          direction: { enum: ['asc', 'desc'] },
        },
        required: ['path', 'direction'],
        additionalProperties: false,
      },
    },
    limit: { type: 'integer', minimum: 1, maximum: 100 },
    after: text,
    expand: { type: 'integer', minimum: 0, maximum: 3 },
    include: { type: 'array', items: text },
    locale: text,
    fallback: { type: 'boolean' },
  };

  for (const path of ['/v1/content/query', '/v1/query', '/v1/preview/query']) {
    query(
      path,
      path === '/v1/query' ? 'content:read' : path === '/v1/content/query' ? DELIVERY : undefined,
      'Query content with filters, search, projections and bounded references',
      properties,
      async (tx, b, c, actor) => {
        if (path === '/v1/query') {
          return queryContent(tx, b, { actor });
        }
        if (path === '/v1/content/query') {
          return queryContent(tx, b, deliveryContext(deliveryCaller(c)));
        }
        const session = await previewSession(tx, c);
        return {
          ...(await queryContent(tx, b, await sessionContext(tx, session))),
          preview: previewMetadata(session),
        };
      },
    );
    paths[path].post.requestBody.content['application/json'].schema.required = ['model'];
    if (path.includes('/preview/')) {
      paths[path].post.security = [{ previewToken: [] }];
    }
  }

  for (const path of ['/v1/content/resolve', '/v1/preview/resolve']) {
    query(
      path,
      path.includes('/preview/') ? undefined : DELIVERY,
      'Resolve a site path to a visible entry or a redirect',
      { path: text },
      async (tx, b, c) => {
        if (!path.includes('/preview/')) {
          return resolveRoute(tx, b.path, deliveryContext(deliveryCaller(c)));
        }
        const session = await previewSession(tx, c);
        return {
          ...(await resolveRoute(tx, b.path, await sessionContext(tx, session))),
          preview: previewMetadata(session),
        };
      },
    );
    if (path.includes('/preview/')) {
      paths[path].post.security = [{ previewToken: [] }];
    }
  }
}
