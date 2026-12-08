import type { Hono } from 'hono';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { ApiError } from './errors.js';
import { createMcpServer } from './mcp.js';
import { SupaCMS } from './sdk.js';

export const MCP_INTERNAL_ORIGIN = 'http://supacms.internal';
const PROFILES = ['editorial', 'full'] as const;

/**
 * Remote Streamable HTTP MCP. Stateless: each request builds a fresh server whose CMS client
 * replays the caller's exact Authorization header through `app.request`, so every tool call
 * passes the same auth, scopes, model and field policies and rate limits as direct HTTP.
 */
export function mountMcp(app: Hono, spec: () => Record<string, unknown>) {
  const transport: typeof fetch = async (input, init) =>
    app.request(input instanceof Request ? input : String(input), init);

  app.all('/mcp', async c => {
    const authorization = c.req.header('Authorization');
    const token = authorization?.match(/^Bearer (\S+)$/)?.[1];
    if (!token) {
      throw new ApiError(401, 'unauthorized', 'A bearer token is required');
    }

    // Fail before any MCP handshake so an invalid credential never sees a tool list.
    const me = await app.request(`${MCP_INTERNAL_ORIGIN}/v1/me`, {
      headers: { Authorization: authorization! },
    });
    if (!me.ok) {
      const retryAfter = me.headers.get('Retry-After');
      if (retryAfter) {
        c.header('Retry-After', retryAfter);
      }
      return c.json(await me.json(), me.status as any);
    }

    const profile = c.req.query('profile') ?? 'editorial';
    if (!(PROFILES as readonly string[]).includes(profile)) {
      throw new ApiError(422, 'invalid_profile', 'profile must be editorial or full');
    }

    // A stateless server has no standalone stream to offer server-initiated messages on.
    if (c.req.method === 'GET') {
      c.header('Allow', 'POST, DELETE');
      return c.json(
        {
          jsonrpc: '2.0',
          error: { code: -32000, message: 'Method not allowed: this MCP endpoint is stateless' },
          id: null,
        },
        405,
      );
    }

    const server = createMcpServer(spec(), new SupaCMS(MCP_INTERNAL_ORIGIN, token, transport), [], {
      profile: profile as (typeof PROFILES)[number],
      stateless: true,
    });
    const mcp = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    try {
      await server.connect(mcp);
      const response = await mcp.handleRequest(c.req.raw);
      // Returning through the context keeps the CORS, request-id and cache headers set by middleware.
      return c.newResponse(response.body, response);
    } finally {
      await server.close();
    }
  });
}
