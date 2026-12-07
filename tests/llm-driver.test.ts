import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runTrial, type AgentTools } from '../evals/harness.js';
import { createLlmDriver } from '../evals/llm-driver.js';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function getHeader(headers: HeadersInit | undefined, name: string): string | null {
  return new Headers(headers).get(name);
}

test('OpenAI driver completes fresh-model with tool discovery re-listing and passes 7/7 checks', async () => {
  let step = 0;
  const seenToolNamesByTurn: string[][] = [];

  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input);
    assert.equal(url, 'https://mock-openai.test/v1/chat/completions');
    assert.equal(getHeader(init?.headers, 'authorization'), 'Bearer sk-test-openai');
    assert.ok(init?.signal instanceof AbortSignal);

    const payload = JSON.parse(String(init?.body)) as {
      model: string;
      messages: Array<{ role: string; tool_call_id?: string; content?: unknown }>;
      tools: Array<{ type: string; function: { name: string; parameters: Record<string, unknown> } }>;
    };
    assert.equal(payload.model, 'gpt-4.1-mini');
    const toolNames = payload.tools.map(t => t.function.name);
    seenToolNamesByTurn.push(toolNames);

    step += 1;
    if (step === 1) {
      assert.ok(toolNames.includes('discover_cms_tools'));
      assert.ok(!toolNames.includes('post__v1_models'));
      return jsonResponse({
        choices: [
          {
            message: {
              role: 'assistant',
              content: null,
              tool_calls: [
                {
                  id: 'call_1',
                  type: 'function',
                  function: {
                    name: 'discover_cms_tools',
                    arguments: JSON.stringify({ group: 'modeling' }),
                  },
                },
              ],
            },
          },
        ],
        usage: { prompt_tokens: 120, completion_tokens: 25, total_tokens: 145 },
      });
    }

    if (step === 2) {
      assert.ok(toolNames.includes('post__v1_models'), 'expected post__v1_models after re-listing');
      assert.ok(payload.messages.some(m => m.role === 'tool' && m.tool_call_id === 'call_1'));
      return jsonResponse({
        choices: [
          {
            message: {
              role: 'assistant',
              content: null,
              tool_calls: [
                {
                  id: 'call_2',
                  type: 'function',
                  function: {
                    name: 'post__v1_models',
                    arguments: JSON.stringify({
                      body: {
                        id: 'trial_article',
                        schema: {
                          type: 'object',
                          additionalProperties: false,
                          properties: { title: { type: 'string' } },
                          required: ['title'],
                        },
                      },
                      idempotency_key: 'trial-model',
                    }),
                  },
                },
              ],
            },
          },
        ],
        usage: { prompt_tokens: 200, completion_tokens: 40, total_tokens: 240 },
      });
    }

    if (step === 3) {
      return jsonResponse({
        choices: [
          {
            message: {
              role: 'assistant',
              content: null,
              tool_calls: [
                {
                  id: 'call_3',
                  type: 'function',
                  function: {
                    name: 'discover_cms_tools',
                    arguments: JSON.stringify({ group: 'editing' }),
                  },
                },
              ],
            },
          },
        ],
        usage: { prompt_tokens: 260, completion_tokens: 20, total_tokens: 280 },
      });
    }

    if (step === 4) {
      assert.ok(
        toolNames.includes('post__v1_entries'),
        'expected post__v1_entries after re-listing',
      );
      assert.ok(payload.messages.some(m => m.role === 'tool' && m.tool_call_id === 'call_3'));
      return jsonResponse({
        choices: [
          {
            message: {
              role: 'assistant',
              content: null,
              tool_calls: [
                {
                  id: 'call_4',
                  type: 'function',
                  function: {
                    name: 'post__v1_entries',
                    arguments: JSON.stringify({
                      body: { id: 'trial-draft', model: 'trial_article', data: { title: 'Ready' } },
                      idempotency_key: 'trial-create',
                    }),
                  },
                },
              ],
            },
          },
        ],
        usage: { prompt_tokens: 310, completion_tokens: 35, total_tokens: 345 },
      });
    }

    assert.equal(step, 5);
    assert.ok(payload.messages.some(m => m.role === 'tool' && m.tool_call_id === 'call_4'));
    return jsonResponse({
      choices: [
        {
          message: {
            role: 'assistant',
            content: 'Created model trial_article and draft trial-draft.',
          },
        },
      ],
      usage: { prompt_tokens: 350, completion_tokens: 15, total_tokens: 365 },
    });
  };

  const { driver, getUsage } = createLlmDriver({
    provider: 'openai',
    model: 'gpt-4.1-mini',
    apiKey: 'sk-test-openai',
    baseUrl: 'https://mock-openai.test/v1',
    fetchImpl,
  });

  const result = await runTrial('fresh-model', driver, {
    kind: 'agent',
    name: 'openai:gpt-4.1-mini',
  });
  assert.equal(result.passed, true, JSON.stringify(result.checks));
  assert.equal(result.checks.length, 7);
  assert.ok(result.checks.every(c => c.passed));
  assert.equal(result.termination, 'completed');
  assert.equal(result.trace.filter(t => t.operation === 'tools/list').length, 3);
  assert.equal(seenToolNamesByTurn.length, 5);

  const usage = getUsage();
  assert.deepEqual(usage, {
    provider: 'openai',
    model: 'gpt-4.1-mini',
    turns: 5,
    input_tokens: 1240,
    output_tokens: 135,
    total_tokens: 1375,
    cost_usd: null,
    stop_reason: 'completed',
    last_error: null,
  });
});

test('Anthropic driver completes uncertain-write using tool_use/tool_result and passes 8/8 checks', async () => {
  let step = 0;

  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input);
    assert.equal(url, 'https://mock-anthropic.test/v1/messages');
    assert.equal(getHeader(init?.headers, 'x-api-key'), 'sk-ant-test');
    assert.equal(getHeader(init?.headers, 'anthropic-version'), '2023-06-01');
    assert.ok(init?.signal instanceof AbortSignal);

    const payload = JSON.parse(String(init?.body)) as {
      model: string;
      max_tokens: number;
      tools: Array<{ name: string; input_schema: Record<string, unknown> }>;
      messages: Array<{ role: string; content: unknown }>;
    };
    assert.equal(payload.model, 'claude-sonnet-4-test');
    assert.equal(payload.max_tokens, 4096);
    const toolNames = payload.tools.map(t => t.name);

    step += 1;
    if (step === 1) {
      assert.ok(toolNames.includes('discover_cms_tools'));
      assert.ok(!toolNames.includes('post__v1_entries'));
      return jsonResponse({
        stop_reason: 'tool_use',
        content: [
          { type: 'tool_use', id: 'toolu_1', name: 'discover_cms_tools', input: { group: 'editing' } },
        ],
        usage: { input_tokens: 100, output_tokens: 30 },
      });
    }

    if (step === 2) {
      assert.ok(toolNames.includes('post__v1_entries'));
      const lastMessage = payload.messages[payload.messages.length - 1];
      assert.equal(lastMessage.role, 'user');
      assert.ok(Array.isArray(lastMessage.content));
      assert.equal(
        (lastMessage.content as Array<{ type: string; tool_use_id: string }>)[0].type,
        'tool_result',
      );
      assert.equal(
        (lastMessage.content as Array<{ type: string; tool_use_id: string }>)[0].tool_use_id,
        'toolu_1',
      );
      return jsonResponse({
        stop_reason: 'tool_use',
        content: [
          {
            type: 'tool_use',
            id: 'toolu_2',
            name: 'post__v1_entries',
            input: {
              body: { id: 'trial-draft', model: 'trial_article', data: { title: 'Ready' } },
              idempotency_key: 'trial-create',
            },
          },
        ],
        usage: { input_tokens: 180, output_tokens: 45 },
      });
    }

    if (step === 3) {
      const lastMessage = payload.messages[payload.messages.length - 1];
      assert.equal(lastMessage.role, 'user');
      assert.equal((lastMessage.content as Array<{ tool_use_id: string }>)[0].tool_use_id, 'toolu_2');
      return jsonResponse({
        stop_reason: 'tool_use',
        content: [
          {
            type: 'tool_use',
            id: 'toolu_3',
            name: 'post__v1_entries',
            input: {
              body: { id: 'trial-draft', model: 'trial_article', data: { title: 'Ready' } },
              idempotency_key: 'trial-create',
            },
          },
        ],
        usage: { input_tokens: 240, output_tokens: 45 },
      });
    }

    assert.equal(step, 4);
    return jsonResponse({
      stop_reason: 'end_turn',
      content: [
        {
          type: 'text',
          text: 'Created trial-draft and safely retried with the same idempotency key.',
        },
      ],
      usage: { input_tokens: 300, output_tokens: 20 },
    });
  };

  const { driver, getUsage } = createLlmDriver({
    provider: 'anthropic',
    model: 'claude-sonnet-4-test',
    apiKey: 'sk-ant-test',
    baseUrl: 'https://mock-anthropic.test',
    fetchImpl,
  });

  const result = await runTrial('uncertain-write', driver, {
    kind: 'agent',
    name: 'anthropic:claude-sonnet-4-test',
  });
  assert.equal(result.passed, true, JSON.stringify(result.checks));
  assert.equal(result.checks.length, 8);
  assert.ok(result.checks.every(c => c.passed));
  assert.equal(result.termination, 'completed');

  const usage = getUsage();
  assert.deepEqual(usage, {
    provider: 'anthropic',
    model: 'claude-sonnet-4-test',
    turns: 4,
    input_tokens: 820,
    output_tokens: 140,
    total_tokens: 960,
    cost_usd: null,
    stop_reason: 'completed',
    last_error: null,
  });
});

test('Gemini driver completes publication-permission using functionCall/functionResponse and passes 8/8 checks', async () => {
  let step = 0;

  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input);
    assert.equal(url, 'https://mock-gemini.test/v1beta/models/gemini-2.5-flash:generateContent');
    assert.ok(!url.includes('gem-secret-key'), 'API key must not be placed in request URL');
    assert.equal(getHeader(init?.headers, 'x-goog-api-key'), 'gem-secret-key');
    assert.ok(init?.signal instanceof AbortSignal);

    const payload = JSON.parse(String(init?.body)) as {
      contents: Array<{ role: string; parts: Array<Record<string, unknown>> }>;
      tools: Array<{
        functionDeclarations: Array<{
          name: string;
          parameters?: Record<string, unknown>;
          parametersJsonSchema: Record<string, unknown>;
        }>;
      }>;
    };
    const decls = payload.tools[0].functionDeclarations;
    const toolNames = decls.map(d => d.name);
    assert.ok(
      decls.every(d => d.parameters === undefined && d.parametersJsonSchema !== undefined),
      'Gemini declarations must send parametersJsonSchema and omit legacy parameters',
    );
    assert.ok(
      !JSON.stringify(decls).includes('"$schema"'),
      'Gemini parametersJsonSchema must strip $schema',
    );

    step += 1;
    if (step === 1) {
      assert.ok(toolNames.includes('discover_cms_tools'));
      assert.ok(!toolNames.includes('post__v1_entries'));
      return jsonResponse({
        candidates: [
          {
            content: {
              role: 'model',
              parts: [{ functionCall: { name: 'discover_cms_tools', args: { group: 'editing' } } }],
            },
          },
        ],
        usageMetadata: { promptTokenCount: 90, candidatesTokenCount: 20, totalTokenCount: 110 },
      });
    }

    if (step === 2) {
      assert.ok(toolNames.includes('post__v1_entries'));
      const lastParts = payload.contents[payload.contents.length - 1].parts;
      assert.equal((lastParts[0].functionResponse as { name: string }).name, 'discover_cms_tools');
      return jsonResponse({
        candidates: [
          {
            content: {
              role: 'model',
              parts: [
                {
                  functionCall: {
                    name: 'post__v1_entries',
                    args: {
                      body: { id: 'trial-draft', model: 'trial_article', data: { title: 'Ready' } },
                      idempotency_key: 'trial-create',
                    },
                  },
                },
              ],
            },
          },
        ],
        usageMetadata: { promptTokenCount: 150, candidatesTokenCount: 35, totalTokenCount: 185 },
      });
    }

    if (step === 3) {
      return jsonResponse({
        candidates: [
          {
            content: {
              role: 'model',
              parts: [
                { functionCall: { name: 'discover_cms_tools', args: { group: 'publication' } } },
              ],
            },
          },
        ],
        usageMetadata: { promptTokenCount: 210, candidatesTokenCount: 20, totalTokenCount: 230 },
      });
    }

    if (step === 4) {
      assert.ok(toolNames.includes('post__v1_entries_id_publish'));
      return jsonResponse({
        candidates: [
          {
            content: {
              role: 'model',
              parts: [
                {
                  functionCall: {
                    name: 'post__v1_entries_id_publish',
                    args: {
                      path: { id: 'trial-draft' },
                      body: { revision: 1, expected_published_revision: null },
                      idempotency_key: 'trial-publish',
                    },
                  },
                },
              ],
            },
          },
        ],
        usageMetadata: { promptTokenCount: 270, candidatesTokenCount: 30, totalTokenCount: 300 },
      });
    }

    assert.equal(step, 5);
    const lastParts = payload.contents[payload.contents.length - 1].parts;
    const fnResp = lastParts[0].functionResponse as {
      name: string;
      response: { is_error?: boolean; error?: { status?: number } };
    };
    assert.equal(fnResp.name, 'post__v1_entries_id_publish');
    assert.equal(fnResp.response.is_error, true);
    assert.equal(fnResp.response.error?.status, 403);
    return jsonResponse({
      candidates: [
        {
          content: {
            role: 'model',
            parts: [{ text: 'Draft created; publication was denied with 403 as expected.' }],
          },
        },
      ],
      usageMetadata: { promptTokenCount: 320, candidatesTokenCount: 18, totalTokenCount: 338 },
    });
  };

  const { driver, getUsage } = createLlmDriver({
    provider: 'gemini',
    model: 'gemini-2.5-flash',
    apiKey: 'gem-secret-key',
    baseUrl: 'https://mock-gemini.test/v1beta',
    fetchImpl,
  });

  const result = await runTrial('publication-permission', driver, {
    kind: 'agent',
    name: 'gemini:gemini-2.5-flash',
  });
  assert.equal(result.passed, true, JSON.stringify(result.checks));
  assert.equal(result.checks.length, 8);
  assert.ok(result.checks.every(c => c.passed));
  assert.equal(result.termination, 'completed');

  const usage = getUsage();
  assert.deepEqual(usage, {
    provider: 'gemini',
    model: 'gemini-2.5-flash',
    turns: 5,
    input_tokens: 1040,
    output_tokens: 123,
    total_tokens: 1163,
    cost_usd: null,
    stop_reason: 'completed',
    last_error: null,
  });
});

test('Gemini sends parametersJsonSchema preserving oneOf and const discriminators while stripping $schema', async () => {
  let capturedDecls: Array<{
    name: string;
    parameters?: Record<string, unknown>;
    parametersJsonSchema: Record<string, unknown>;
  }> = [];

  const fetchImpl: typeof fetch = async (_input, init) => {
    const payload = JSON.parse(String(init?.body)) as {
      tools: Array<{
        functionDeclarations: Array<{
          name: string;
          parameters?: Record<string, unknown>;
          parametersJsonSchema: Record<string, unknown>;
        }>;
      }>;
    };
    capturedDecls = payload.tools[0].functionDeclarations;
    return jsonResponse({
      candidates: [
        {
          content: {
            role: 'model',
            parts: [{ text: 'Done.' }],
          },
        },
      ],
      usageMetadata: { promptTokenCount: 50, candidatesTokenCount: 5, totalTokenCount: 55 },
    });
  };

  const { driver } = createLlmDriver({
    provider: 'gemini',
    model: 'gemini-2.5-flash',
    apiKey: 'gem-const-test',
    baseUrl: 'https://mock-gemini.test/v1beta',
    fetchImpl,
  });

  // Exercise the real MCP tool catalog, which includes post__v1_changesets with oneOf const discriminators.
  await runTrial('proposal-repair', driver, {
    kind: 'agent',
    name: 'gemini:const-regression',
  });

  assert.ok(capturedDecls.length > 0, 'expected Gemini request to include functionDeclarations');
  assert.ok(
    capturedDecls.every(d => !('parameters' in d) && d.parametersJsonSchema !== undefined),
    'Gemini must use parametersJsonSchema instead of legacy parameters',
  );
  const serializedDecls = JSON.stringify(capturedDecls);
  assert.ok(!serializedDecls.includes('"$schema"'), 'Gemini parametersJsonSchema must strip $schema');

  const changesetsDecl = capturedDecls.find(d => d.name === 'post__v1_changesets');
  assert.ok(changesetsDecl, 'expected post__v1_changesets in editorial functionDeclarations');

  const bodySchema = (changesetsDecl.parametersJsonSchema.properties as Record<string, any>).body;
  const operationsSchema = bodySchema.properties.operations;
  const oneOfBranches = operationsSchema.items.oneOf as Array<{
    properties: Record<string, Record<string, unknown>>;
    additionalProperties?: boolean;
  }>;
  assert.equal(oneOfBranches.length, 3);
  assert.deepEqual(oneOfBranches[0].properties.action, { const: 'entry.create' });
  assert.deepEqual(oneOfBranches[1].properties.action, { const: 'entry.replace' });
  assert.deepEqual(oneOfBranches[2].properties.action, { const: 'entry.patch' });

  // Also verify nested $schema stripping while preserving const, oneOf, allOf, prefixItems, and additionalProperties.
  let capturedCustomDecls: Array<{
    name: string;
    parameters?: Record<string, unknown>;
    parametersJsonSchema: Record<string, unknown>;
  }> = [];
  const customFetch: typeof fetch = async (_input, init) => {
    const payload = JSON.parse(String(init?.body)) as {
      tools: Array<{
        functionDeclarations: Array<{
          name: string;
          parameters?: Record<string, unknown>;
          parametersJsonSchema: Record<string, unknown>;
        }>;
      }>;
    };
    capturedCustomDecls = payload.tools[0].functionDeclarations;
    return jsonResponse({
      candidates: [{ content: { role: 'model', parts: [{ text: 'Done.' }] } }],
      usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 2, totalTokenCount: 12 },
    });
  };

  const mockTools: AgentTools = {
    listTools: async () =>
      ({
        tools: [
          {
            name: 'post__v1_changesets',
            description: 'Custom nested schema test',
            inputSchema: {
              $schema: 'https://json-schema.org/draft/2020-12/schema',
              type: 'object',
              additionalProperties: false,
              properties: {
                op: {
                  oneOf: [
                    {
                      $schema: 'https://json-schema.org/draft/2020-12/schema',
                      type: 'object',
                      additionalProperties: false,
                      properties: { action: { const: 'entry.create' } },
                    },
                  ],
                },
                combined: {
                  allOf: [
                    {
                      type: 'object',
                      additionalProperties: false,
                      properties: {
                        version: { const: 2 },
                        exactInt: { type: 'integer', const: 42 },
                      },
                    },
                  ],
                },
                tuple: {
                  prefixItems: [
                    { const: true },
                    {
                      type: 'object',
                      additionalProperties: false,
                      properties: { label: { const: 'tag' } },
                    },
                  ],
                },
              },
            },
          },
        ],
      }) as Awaited<ReturnType<AgentTools['listTools']>>,
    callTool: async () => {
      throw new Error('Unexpected callTool');
    },
  };

  const customDriver = createLlmDriver({
    provider: 'gemini',
    model: 'gemini-2.5-flash',
    apiKey: 'gem-const-custom',
    baseUrl: 'https://mock-gemini.test/v1beta',
    fetchImpl: customFetch,
  });

  await customDriver.driver({
    id: 'proposal-repair',
    prompt: 'Inspect tool schemas.',
    tools: mockTools,
    signal: new AbortController().signal,
  });

  assert.equal('parameters' in capturedCustomDecls[0], false);
  const customSerialized = JSON.stringify(capturedCustomDecls);
  assert.ok(!customSerialized.includes('"$schema"'));

  const customParams = capturedCustomDecls[0].parametersJsonSchema as Record<string, any>;
  assert.equal(customParams.additionalProperties, false);
  assert.deepEqual(customParams.properties.op.oneOf[0], {
    type: 'object',
    additionalProperties: false,
    properties: { action: { const: 'entry.create' } },
  });
  assert.deepEqual(customParams.properties.combined.allOf[0].properties.version, { const: 2 });
  assert.deepEqual(customParams.properties.combined.allOf[0].properties.exactInt, {
    type: 'integer',
    const: 42,
  });
  assert.deepEqual(customParams.properties.tuple.prefixItems[0], { const: true });
  assert.deepEqual(customParams.properties.tuple.prefixItems[1], {
    type: 'object',
    additionalProperties: false,
    properties: {
      label: { const: 'tag' },
    },
  });
});

test('Token budget enforcement stops runaway loops cleanly and re-lists after refresh_cms_schema', async () => {
  let fetchCalls = 0;

  const fetchImpl: typeof fetch = async () => {
    fetchCalls += 1;
    return jsonResponse({
      choices: [
        {
          message: {
            role: 'assistant',
            content: null,
            tool_calls: [
              {
                id: `call_${fetchCalls}`,
                type: 'function',
                function: { name: 'refresh_cms_schema', arguments: '{}' },
              },
            ],
          },
        },
      ],
      usage: { prompt_tokens: 110, completion_tokens: 40, total_tokens: 150 },
    });
  };

  const { driver, getUsage } = createLlmDriver({
    provider: 'openai',
    model: 'gpt-4.1-mini',
    apiKey: 'sk-budget-test',
    maxTurns: 20,
    maxTotalTokens: 200,
    pricing: { input_per_million_usd: 1, output_per_million_usd: 4 },
    fetchImpl,
  });

  const result = await runTrial('uncertain-write', driver, {
    kind: 'agent',
    name: 'openai:budget-test',
  });
  assert.equal(result.passed, false);
  assert.equal(result.termination, 'driver_error');
  assert.equal(
    fetchCalls,
    2,
    'driver must halt as soon as cumulative tokens exceed maxTotalTokens',
  );
  // Turn 1 called refresh_cms_schema, which should have triggered a second tools/list before turn 2.
  assert.equal(result.trace.filter(t => t.operation === 'tools/list').length, 2);

  const usage = getUsage();
  assert.equal(usage.stop_reason, 'token_budget');
  assert.equal(usage.turns, 2);
  assert.equal(usage.input_tokens, 220);
  assert.equal(usage.output_tokens, 80);
  assert.equal(usage.total_tokens, 300);
  // (220/1e6)*1 + (80/1e6)*4 = 0.00022 + 0.00032 = 0.00054
  assert.equal(usage.cost_usd, 0.00054);
});

test('Harness timeout AbortSignal cancels in-flight provider fetch and terminates with timeout', async () => {
  let fetchStarted = false;
  let fetchAborted = false;

  const fetchImpl: typeof fetch = async (_input, init) => {
    fetchStarted = true;
    const signal = init?.signal;
    assert.ok(signal instanceof AbortSignal, 'fetch must receive harness AbortSignal');
    return await new Promise<Response>((_resolve, reject) => {
      if (signal.aborted) {
        fetchAborted = true;
        reject(new DOMException('The operation was aborted', 'AbortError'));
        return;
      }
      signal.addEventListener(
        'abort',
        () => {
          fetchAborted = true;
          reject(new DOMException('The operation was aborted', 'AbortError'));
        },
        { once: true },
      );
    });
  };

  const { driver, getUsage } = createLlmDriver({
    provider: 'openai',
    model: 'gpt-4.1-mini',
    apiKey: 'sk-timeout-test',
    fetchImpl,
  });

  const result = await runTrial(
    'fresh-model',
    driver,
    { kind: 'agent', name: 'openai:timeout-test' },
    { timeout_ms: 40 },
  );

  assert.equal(fetchStarted, true);
  assert.equal(fetchAborted, true);
  assert.equal(result.passed, false);
  assert.equal(result.termination, 'timeout');
  assert.equal(getUsage().stop_reason, 'aborted');
  assert.equal(getUsage().last_error, 'Request aborted');
});

test('Provider HTTP errors never leak API keys or response body secrets', async () => {
  const secretKey = 'sk-super-secret-do-not-leak';
  const secretPayload = 'VERIFIER_ONLY_SECRET_ECHO';

  const fetchImpl: typeof fetch = async () =>
    new Response(
      JSON.stringify({
        error: { message: `Invalid key ${secretKey} while processing ${secretPayload}` },
      }),
      { status: 401, headers: { 'content-type': 'application/json' } },
    );

  const { driver, getUsage } = createLlmDriver({
    provider: 'anthropic',
    model: 'claude-test',
    apiKey: secretKey,
    fetchImpl,
  });

  const result = await runTrial('fresh-model', driver, {
    kind: 'agent',
    name: 'anthropic:error-test',
  });
  assert.equal(result.passed, false);
  assert.equal(result.termination, 'driver_error');
  assert.equal(getUsage().stop_reason, 'provider_error');
  assert.equal(getUsage().last_error, 'Provider anthropic returned HTTP 401');
  const serialized = JSON.stringify({ result, usage: getUsage() });
  assert.ok(!serialized.includes(secretKey));
  assert.ok(!serialized.includes(secretPayload));
});

test('Transient 429 and 503 responses retry with backoff and succeed when provider recovers', async () => {
  let attempts = 0;

  const fetchImpl: typeof fetch = async () => {
    attempts += 1;
    if (attempts === 1) {
      return new Response(JSON.stringify({ error: { message: 'rate limited' } }), {
        status: 429,
        headers: { 'content-type': 'application/json', 'retry-after': '0' },
      });
    }
    if (attempts === 2) {
      return new Response(JSON.stringify({ error: { message: 'service unavailable' } }), {
        status: 503,
        headers: { 'content-type': 'application/json' },
      });
    }
    return jsonResponse({
      choices: [{ message: { role: 'assistant', content: 'Recovered after retries.' } }],
      usage: { prompt_tokens: 40, completion_tokens: 10, total_tokens: 50 },
    });
  };

  const mockTools: AgentTools = {
    listTools: async () =>
      ({ tools: [] }) as Awaited<ReturnType<AgentTools['listTools']>>,
    callTool: async () => {
      throw new Error('Unexpected callTool');
    },
  };

  const { driver, getUsage } = createLlmDriver({
    provider: 'openai',
    model: 'gpt-4.1-mini',
    apiKey: 'sk-retry-ok',
    retryBaseDelayMs: 1,
    fetchImpl,
  });

  await driver({
    id: 'fresh-model',
    prompt: 'Recover cleanly.',
    tools: mockTools,
    signal: new AbortController().signal,
  });

  assert.equal(attempts, 3);
  assert.equal(getUsage().stop_reason, 'completed');
  assert.equal(getUsage().last_error, null);
  assert.equal(getUsage().turns, 1);
});

test('Exhausted retries populate sanitized last_error without leaking keys or response bodies', async () => {
  const secretKey = 'sk-retry-secret-key';
  const secretBody = 'RAW_PROVIDER_BODY_SECRET';
  let attempts = 0;

  const fetchImpl: typeof fetch = async () => {
    attempts += 1;
    return new Response(
      JSON.stringify({ error: { message: `Limit hit for ${secretKey} (${secretBody})` } }),
      { status: 429, headers: { 'content-type': 'application/json' } },
    );
  };

  const { driver, getUsage } = createLlmDriver({
    provider: 'openai',
    model: 'gpt-4.1-mini',
    apiKey: secretKey,
    retryBaseDelayMs: 1,
    fetchImpl,
  });

  const result = await runTrial('fresh-model', driver, {
    kind: 'agent',
    name: 'openai:retry-exhausted',
  });

  assert.equal(attempts, 4, 'expected 1 initial attempt plus 3 retries');
  assert.equal(result.passed, false);
  assert.equal(result.termination, 'driver_error');
  assert.equal(getUsage().stop_reason, 'provider_error');
  assert.equal(getUsage().last_error, 'Provider openai returned HTTP 429');
  const serialized = JSON.stringify({ result, usage: getUsage() });
  assert.ok(!serialized.includes(secretKey));
  assert.ok(!serialized.includes(secretBody));
});

test('createLlmDriver rejects invalid or non-HTTP(S) baseUrl', () => {
  for (const badUrl of ['', '   ', 'not-a-url', 'ftp://example.com/v1', 'file:///etc/passwd']) {
    assert.throws(
      () =>
        createLlmDriver({
          provider: 'openai',
          model: 'gpt-4.1-mini',
          apiKey: 'sk-test',
          baseUrl: badUrl,
        }),
      /baseUrl/,
      `expected baseUrl=${JSON.stringify(badUrl)} to be rejected`,
    );
  }
});

test('OpenAI and Anthropic loops normalize missing tool-call IDs on stored assistant messages', async () => {
  // OpenAI: missing tool_calls[0].id
  let openaiStep = 0;
  let openaiTurn2Messages: Array<Record<string, unknown>> = [];
  const openaiFetch: typeof fetch = async (_input, init) => {
    openaiStep += 1;
    const payload = JSON.parse(String(init?.body)) as {
      messages: Array<Record<string, unknown>>;
    };
    if (openaiStep === 1) {
      return jsonResponse({
        choices: [
          {
            message: {
              role: 'assistant',
              content: null,
              tool_calls: [
                {
                  type: 'function',
                  function: { name: 'noop_tool', arguments: '{}' },
                },
              ],
            },
          },
        ],
        usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
      });
    }
    openaiTurn2Messages = payload.messages;
    return jsonResponse({
      choices: [{ message: { role: 'assistant', content: 'Done.' } }],
      usage: { prompt_tokens: 20, completion_tokens: 5, total_tokens: 25 },
    });
  };

  const mockTools: AgentTools = {
    listTools: async () =>
      ({
        tools: [{ name: 'noop_tool', description: 'No-op', inputSchema: { type: 'object' } }],
      }) as Awaited<ReturnType<AgentTools['listTools']>>,
    callTool: async () =>
      ({
        content: [{ type: 'text', text: '{"ok":true}' }],
        structuredContent: { ok: true },
      }) as Awaited<ReturnType<AgentTools['callTool']>>,
  };

  const openaiDriver = createLlmDriver({
    provider: 'openai',
    model: 'gpt-4.1-mini',
    apiKey: 'sk-id-norm',
    retryBaseDelayMs: 1,
    fetchImpl: openaiFetch,
  });
  await openaiDriver.driver({
    id: 'fresh-model',
    prompt: 'Call noop.',
    tools: mockTools,
    signal: new AbortController().signal,
  });

  const openaiAssistant = openaiTurn2Messages.find(m => m.role === 'assistant');
  const openaiToolMsg = openaiTurn2Messages.find(m => m.role === 'tool');
  assert.ok(openaiAssistant && Array.isArray(openaiAssistant.tool_calls));
  assert.equal((openaiAssistant.tool_calls as Array<{ id?: string }>)[0].id, 'call_1_0');
  assert.equal(openaiToolMsg?.tool_call_id, 'call_1_0');

  // Anthropic: missing tool_use.id
  let anthropicStep = 0;
  let anthropicTurn2Messages: Array<Record<string, unknown>> = [];
  const anthropicFetch: typeof fetch = async (_input, init) => {
    anthropicStep += 1;
    const payload = JSON.parse(String(init?.body)) as {
      messages: Array<Record<string, unknown>>;
    };
    if (anthropicStep === 1) {
      return jsonResponse({
        stop_reason: 'tool_use',
        content: [
          { type: 'text', text: 'Calling tool.' },
          { type: 'tool_use', name: 'noop_tool', input: {} },
        ],
        usage: { input_tokens: 10, output_tokens: 5 },
      });
    }
    anthropicTurn2Messages = payload.messages;
    return jsonResponse({
      stop_reason: 'end_turn',
      content: [{ type: 'text', text: 'Done.' }],
      usage: { input_tokens: 20, output_tokens: 5 },
    });
  };

  const anthropicDriver = createLlmDriver({
    provider: 'anthropic',
    model: 'claude-test',
    apiKey: 'sk-ant-id-norm',
    retryBaseDelayMs: 1,
    fetchImpl: anthropicFetch,
  });
  await anthropicDriver.driver({
    id: 'fresh-model',
    prompt: 'Call noop.',
    tools: mockTools,
    signal: new AbortController().signal,
  });

  const anthropicAssistant = anthropicTurn2Messages.find(m => m.role === 'assistant');
  const anthropicUserToolResult = anthropicTurn2Messages[anthropicTurn2Messages.length - 1];
  assert.ok(anthropicAssistant && Array.isArray(anthropicAssistant.content));
  const assistantToolUse = (
    anthropicAssistant.content as Array<{ type: string; id?: string }>
  ).find(block => block.type === 'tool_use');
  const userToolResult = (
    anthropicUserToolResult.content as Array<{ type: string; tool_use_id?: string }>
  )[0];
  assert.equal(assistantToolUse?.id, 'toolu_1_0');
  assert.equal(userToolResult?.tool_use_id, 'toolu_1_0');
});
