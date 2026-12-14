import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { connect, migrate, type Database } from '../src/db.js';
import { issueToken } from '../src/auth.js';
import { createApp } from '../src/app.js';
import { mcpDiscoveryTools, mcpOperations, mcpToolNames } from '../src/mcp-groups.js';

const schema = {
  type: 'object',
  properties: { title: { type: 'string' } },
  required: ['title'],
};
const MCP_ACCEPT = 'application/json, text/event-stream';

let db: Database;
let app: ReturnType<typeof createApp>;
let admin: string, writer: string, reader: string;

before(async () => {
  db = await connect();
  await migrate(db);
  admin = await issueToken(db, 'mcp-http-admin', ['admin']);
  writer = await issueToken(db, 'mcp-http-writer', ['content:read', 'content:write']);
  reader = await issueToken(db, 'mcp-http-reader', ['content:read']);
  app = createApp(db, { rateLimit: 0 });
  const created = await app.request('/v1/models', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${admin}`,
      'Content-Type': 'application/json',
      'Idempotency-Key': 'mcp-http-model',
    },
    body: JSON.stringify({ id: 'article', schema }),
  });
  assert.equal(created.status, 200);
});
after(async () => {
  await db.close();
});

async function mcp(token: string, query = '', target = app) {
  const client = new Client({ name: 'mcp-http-test', version: '1' });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`http://cms.test/mcp${query}`), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
      fetch: async (url, init) => target.request(String(url), init),
    }),
  );
  return client;
}

const initialize = (headers: Record<string, string> = {}, query = '') =>
  app.request(`/mcp${query}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: MCP_ACCEPT, ...headers },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: 'raw', version: '1' },
      },
    }),
  });

test('every router operation has exactly one semantic MCP tool and no stale mappings', async () => {
  const spec: any = await (await app.request('/openapi.json')).json();
  const live = Object.entries(spec.paths).flatMap(([path, methods]: [string, any]) =>
    Object.keys(methods).map(method => `${method} ${path}`),
  );
  assert.deepEqual([...live].sort(), Object.keys(mcpOperations).sort());
  assert.equal(mcpToolNames.size, live.length + mcpDiscoveryTools.length);
  for (const name of mcpToolNames) {
    assert.match(name, /^[a-z][a-z0-9_]*$/);
    assert.doesNotMatch(name, /__v1_/);
  }
});

test('/mcp fails closed with 401 before any MCP handshake', async () => {
  const malformed: Record<string, string>[] = [
    {},
    { Authorization: 'Basic abc' },
    { Authorization: 'Bearer' },
    { Authorization: 'Bearer two tokens' },
    { Authorization: 'Bearer not-a-real-token' },
  ];
  for (const headers of malformed) {
    const response = await initialize(headers);
    assert.equal(response.status, 401, JSON.stringify(headers));
    assert.equal(((await response.json()) as any).error.code, 'unauthorized');
  }
  for (const method of ['GET', 'DELETE']) {
    assert.equal((await app.request('/mcp', { method })).status, 401);
  }
  // Authentication precedes profile validation so probing never reveals anything.
  assert.equal((await initialize({}, '?profile=bogus')).status, 401);
  await db.query("UPDATE cms.credentials SET revoked=true WHERE id='mcp-http-reader'");
  try {
    assert.equal((await initialize({ Authorization: `Bearer ${reader}` })).status, 401);
  } finally {
    await db.query("UPDATE cms.credentials SET revoked=false WHERE id='mcp-http-reader'");
  }
});

test('/mcp rejects an unknown profile with 422 and GET with 405', async () => {
  const response = await initialize({ Authorization: `Bearer ${writer}` }, '?profile=bogus');
  assert.equal(response.status, 422);
  assert.equal(((await response.json()) as any).error.code, 'invalid_profile');
  const get = await app.request('/mcp', {
    headers: { Authorization: `Bearer ${writer}`, Accept: 'text/event-stream' },
  });
  assert.equal(get.status, 405);
  assert.match(get.headers.get('Allow') ?? '', /POST/);
});

test('/mcp answers raw initialize in stateless JSON mode without a session id', async () => {
  const response = await initialize({ Authorization: `Bearer ${writer}` });
  assert.equal(response.status, 200);
  assert.match(response.headers.get('Content-Type') ?? '', /application\/json/);
  assert.equal(response.headers.get('Mcp-Session-Id'), null);
  const body: any = await response.json();
  assert.equal(body.result.serverInfo.name, 'supacms');
  assert.equal(body.result.capabilities.tools.listChanged, true);
});

test('editorial profile is the default and lists only the base tools', async () => {
  const client = await mcp(writer);
  try {
    const names = (await client.listTools()).tools.map(t => t.name).sort();
    const base = [
      ...Object.values(mcpOperations)
        .filter(t => t.editorial)
        .map(t => t.name),
      ...mcpDiscoveryTools,
    ].sort();
    assert.deepEqual(names, base);
    assert.equal(names.length, 27);
    assert.ok(names.includes('get_entry_structure'));
    assert.ok(!names.includes('create_model'));
    assert.ok(!names.some(n => n.startsWith('create_content_')));
  } finally {
    await client.close();
  }
});

test('full profile lists every operation plus model-derived creation tools', async () => {
  const client = await mcp(admin, '?profile=full');
  try {
    const tools = (await client.listTools()).tools;
    const names = new Set(tools.map(t => t.name));
    for (const name of mcpToolNames) assert.ok(names.has(name), name);
    const article = tools.find(t => t.name === 'create_content_article');
    assert.ok(article);
    assert.equal(article._meta?.version, 1);
    assert.ok(!(article.inputSchema.required ?? []).includes('idempotency_key'));
  } finally {
    await client.close();
  }
});

test('discover_cms_tools returns callable definitions across stateless requests', async () => {
  const client = await mcp(admin);
  try {
    const discovered: any = (
      await client.callTool({ name: 'discover_cms_tools', arguments: { group: 'modeling' } })
    ).structuredContent;
    const update = discovered.tools.find((t: any) => t.name === 'update_model');
    assert.ok(update.inputSchema.properties.body);
    assert.ok(discovered.groups.some((g: any) => g.id === 'assets'));
    // A later, separate HTTP request on a fresh server can still call the group tool.
    const result = await client.callTool({
      name: 'update_model',
      arguments: { path: { id: 'article' }, body: { title: 'Articles' } },
    });
    assert.notEqual(result.isError, true, JSON.stringify(result.structuredContent));
    assert.equal((result.structuredContent as any).title, 'Articles');
    const unknown = await client.callTool({ name: 'post__v1_models', arguments: {} });
    assert.equal((unknown.structuredContent as any).error.code, 'unknown_tool');
  } finally {
    await client.close();
  }
});

test('/mcp enforces the caller scopes and grants of the forwarded bearer token', async () => {
  const client = await mcp(reader);
  try {
    const context = await client.callTool({ name: 'get_agent_context', arguments: {} });
    assert.notEqual(context.isError, true);
    assert.equal((context.structuredContent as any).identity.id, 'mcp-http-reader');
    const denied = await client.callTool({
      name: 'create_entry',
      arguments: { body: { model: 'article', data: { title: 'No' } } },
    });
    assert.equal(denied.isError, true);
    assert.equal((denied.structuredContent as any).error.status, 403);
    const model = await client.callTool({
      name: 'create_model',
      arguments: { body: { id: 'forbidden', schema } },
    });
    assert.equal((model.structuredContent as any).error.status, 403);
  } finally {
    await client.close();
  }
  const status = await app.request('/v1/models/forbidden/contract', {
    headers: { Authorization: `Bearer ${admin}` },
  });
  assert.equal(status.status, 404);
});

test('delivery tools forward the caller token for private models but never return drafts', async () => {
  const send = (method: string, path: string, body: unknown, key: string) =>
    app.request(path, {
      method,
      headers: {
        Authorization: `Bearer ${admin}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': key,
      },
      body: JSON.stringify(body),
    });
  assert.equal(
    (await send('POST', '/v1/models', { id: 'memo', schema, delivery: 'private' }, 'memo-m'))
      .status,
    200,
  );
  for (const id of ['memo-live', 'memo-draft']) {
    const created = await send(
      'POST',
      '/v1/entries',
      { id, model: 'memo', data: { title: id } },
      `${id}-c`,
    );
    assert.equal(created.status, 200);
  }
  const published = await send(
    'POST',
    '/v1/entries/memo-live/publish',
    { revision: 1, expected_published_revision: null },
    'memo-live-p',
  );
  assert.equal(published.status, 200);
  assert.equal(
    (
      await send(
        'PUT',
        '/v1/entries/memo-live',
        { expected_revision: 1, data: { title: 'unpublished edit' } },
        'memo-live-u',
      )
    ).status,
    200,
  );

  const client = await mcp(reader);
  try {
    const result = await client.callTool({
      name: 'query_content',
      arguments: { body: { model: 'memo' } },
    });
    assert.notEqual(result.isError, true, JSON.stringify(result.structuredContent));
    const items = (result.structuredContent as any).items;
    assert.deepEqual(
      items.map((item: any) => item.id),
      ['memo-live'],
    );
    assert.equal(items[0].data.title, 'memo-live');
    assert.equal(items[0].draft_revision, undefined);
  } finally {
    await client.close();
  }

  const scoped = await issueToken(db, 'mcp-http-article-only', ['content:read'], ['article']);
  const narrow = await mcp(scoped);
  try {
    const denied = await narrow.callTool({
      name: 'query_content',
      arguments: { body: { model: 'memo' } },
    });
    assert.equal(denied.isError, true);
    assert.equal((denied.structuredContent as any).error.status, 403);
  } finally {
    await narrow.close();
  }
});

test('semantic write tools generate idempotency keys or honour explicit ones', async () => {
  const client = await mcp(writer);
  try {
    const body = { model: 'article', data: { title: 'Generated' } };
    const first: any = (await client.callTool({ name: 'create_entry', arguments: { body } }))
      .structuredContent;
    const second: any = (await client.callTool({ name: 'create_entry', arguments: { body } }))
      .structuredContent;
    assert.match(first.id, /^article_[a-f0-9]{16}$/);
    assert.notEqual(first.id, second.id);

    const keyed = {
      body: { id: 'http-keyed', model: 'article', data: { title: 'Keyed' } },
      idempotency_key: 'http-keyed-1',
    };
    const created = await client.callTool({ name: 'create_entry', arguments: keyed });
    const replay = await client.callTool({ name: 'create_entry', arguments: keyed });
    assert.notEqual(created.isError, true);
    assert.deepEqual(replay.structuredContent, created.structuredContent);

    // Without a key the retry is a new write, which the API rejects as a conflict.
    const unkeyed = await client.callTool({
      name: 'create_entry',
      arguments: { body: keyed.body },
    });
    assert.equal((unkeyed.structuredContent as any).error.status, 409);

    const invalid = await client.callTool({
      name: 'create_entry',
      arguments: { ...keyed, idempotency_key: ' leading-space' },
    });
    assert.equal((invalid.structuredContent as any).error.code, 'invalid_arguments');

    const proposal: any = (
      await client.callTool({
        name: 'propose_changeset',
        arguments: {
          body: {
            operations: [
              {
                action: 'entry.create',
                entry: 'http-proposed',
                model: 'article',
                data: { title: 'Via changeset' },
              },
            ],
          },
        },
      })
    ).structuredContent;
    const review: any = (
      await client.callTool({ name: 'review_changeset', arguments: { path: { id: proposal.id } } })
    ).structuredContent;
    assert.equal(review.valid, true);
    const commit = await client.callTool({
      name: 'commit_changeset',
      arguments: { path: { id: proposal.id }, body: {} },
    });
    assert.notEqual(commit.isError, true, JSON.stringify(commit.structuredContent));
    const entry: any = (
      await client.callTool({ name: 'get_entry', arguments: { path: { id: 'http-proposed' } } })
    ).structuredContent;
    assert.equal(entry.model, 'article');
    assert.equal(entry.status, 'draft');
    const tree = await client.callTool({
      name: 'get_entry_structure',
      arguments: { path: { id: entry.id } },
    });
    assert.equal(tree.isError ?? false, false);
    assert.deepEqual((tree.structuredContent as any).proposal, {
      action: 'entry.patch',
      entry: entry.id,
      expected_revision: entry.revision,
    });
  } finally {
    await client.close();
  }
});

test('model-derived creation tools validate data and work without an idempotency key', async () => {
  const client = await mcp(writer, '?profile=full');
  try {
    const bad = await client.callTool({
      name: 'create_content_article',
      arguments: { body: { id: 'typed-bad', data: { title: 42 } } },
    });
    assert.equal((bad.structuredContent as any).error.code, 'invalid_arguments');
    const good = await client.callTool({
      name: 'create_content_article',
      arguments: { body: { id: 'typed-good', data: { title: 'Typed' } } },
    });
    assert.notEqual(good.isError, true, JSON.stringify(good.structuredContent));
    assert.equal((good.structuredContent as any).model, 'article');
  } finally {
    await client.close();
  }
});

test('/mcp is rate limited in the management bucket', async () => {
  const limited = createApp(db, { rateLimit: 2, rateLimitStore: 'memory' });
  let response: Response | undefined;
  // Unauthenticated requests never reach the inner /v1 calls, so only /mcp's own bucket counts.
  for (let i = 0; i < 3; i++) {
    response = await limited.request('/mcp', { method: 'POST' });
  }
  assert.equal(response?.status, 429);
  assert.ok(Number(response?.headers.get('Retry-After')) >= 1);
  const management = await limited.request('/v1/me', {
    headers: { Authorization: `Bearer ${writer}` },
  });
  assert.equal(management.status, 429);
  const delivery = await limited.request('/v1/content-version');
  assert.equal(delivery.status, 200);
});

test('CORS preflight allows the MCP Streamable HTTP headers', async () => {
  const cors = createApp(db, { rateLimit: 0, corsAllowedOrigins: ['https://studio.example'] });
  const preflight = await cors.request('/mcp', {
    method: 'OPTIONS',
    headers: { Origin: 'https://studio.example', 'Access-Control-Request-Method': 'POST' },
  });
  assert.equal(preflight.status, 204);
  const allowed = preflight.headers.get('Access-Control-Allow-Headers') ?? '';
  assert.match(allowed, /Mcp-Session-Id/);
  assert.match(allowed, /Mcp-Protocol-Version/);
  const response = await cors.request('/mcp', {
    method: 'POST',
    headers: { Origin: 'https://studio.example' },
  });
  assert.equal(response.status, 401);
  assert.match(response.headers.get('Access-Control-Expose-Headers') ?? '', /Mcp-Session-Id/);
  const ok = await cors.request('/mcp', {
    method: 'POST',
    headers: {
      Origin: 'https://studio.example',
      Authorization: `Bearer ${writer}`,
      'Content-Type': 'application/json',
      Accept: MCP_ACCEPT,
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
  });
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get('Access-Control-Allow-Origin'), 'https://studio.example');
  assert.match(ok.headers.get('Access-Control-Expose-Headers') ?? '', /Mcp-Session-Id/);
  assert.equal(ok.headers.get('Cache-Control'), 'no-store');
  assert.ok(ok.headers.get('X-Request-Id'));
  assert.ok(Array.isArray(((await ok.json()) as any).result.tools));
});
