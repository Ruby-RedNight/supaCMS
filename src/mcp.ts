import { randomUUID } from 'node:crypto';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import {
  ListToolsRequestSchema,
  CallToolRequestSchema,
  type CallToolRequest,
} from '@modelcontextprotocol/sdk/types.js';
import { Ajv2020 } from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { mcpGroups, mcpOperation, type McpGroup } from './mcp-groups.js';
import { canonicalJson, hash } from './pure.js';
import { CMSApiError, SupaCMS } from './sdk.js';

type Spec = Record<string, any>;
type Validator = ((value: unknown) => boolean) & { errors?: unknown };

// Printable ASCII without surrounding spaces survives HTTP header encoding unchanged.
const idempotencyKeySchema = {
  type: 'string',
  minLength: 1,
  maxLength: 120,
  pattern: '^[\\x21-\\x7e]([\\x20-\\x7e]*[\\x21-\\x7e])?$',
  description:
    'Optional. Reuse the same key to retry a write deterministically; omitted keys are generated per call.',
};

export type McpServerOptions = {
  profile?: 'full' | 'editorial';
  /**
   * Each request gets a fresh server (Streamable HTTP without sessions), so the editorial
   * profile cannot remember a loaded group. Discovery then returns full tool definitions and
   * every catalog tool stays callable; the API still enforces authority on each call.
   */
  stateless?: boolean;
};

function failure(error: unknown) {
  if (
    error instanceof CMSApiError ||
    (error instanceof Error &&
      error.name === 'CMSApiError' &&
      typeof (error as CMSApiError).status === 'number' &&
      typeof (error as CMSApiError).code === 'string')
  ) {
    const apiError = error as CMSApiError;
    return {
      code: apiError.code,
      message: apiError.message,
      status: apiError.status,
      details: apiError.details,
    };
  }
  return { code: 'transport_error', message: 'Unable to complete CMS request' };
}

/**
 * Tools are derived from the same contract as HTTP and TypeScript. The API
 * rechecks scopes, model grants and approvals for every invocation.
 */
export function createMcpServer(
  spec: Spec,
  client: Pick<SupaCMS, 'raw'>,
  _legacyModels: Spec[] = [],
  options: McpServerOptions = {},
) {
  const server = new Server(
    { name: 'supacms', version: '1.1.0' },
    { capabilities: { tools: { listChanged: true } } },
  );
  const ajv = new Ajv2020({ strict: false });
  (addFormats as any)(ajv);
  // Compiling ~100 schemas per stateless HTTP request would dominate its cost.
  const lazyValidator = (schema: Spec, compiler: Ajv2020 = ajv): Validator => {
    let compiled: Validator | undefined;
    const validate: Validator = value => {
      compiled ??= compiler.compile(schema) as Validator;
      const valid = compiled(value);
      validate.errors = compiled.errors;
      return valid;
    };
    return validate;
  };

  const catalog = new Map<string, any>();
  let activeGroup: McpGroup | undefined;
  const listed = (tool: any) =>
    options.profile !== 'editorial' || tool.editorial || tool.group === activeGroup;
  const callable = (tool: any) => options.stateless || listed(tool);

  for (const [path, methods] of Object.entries(spec.paths) as [string, Spec][]) {
    for (const [method, op] of Object.entries(methods) as [string, Spec][]) {
      if (!['get', 'post', 'put', 'patch', 'delete'].includes(method)) {
        continue;
      }
      const { name, group, editorial } = mcpOperation(method, path);
      const properties: Spec = {};
      const required: string[] = [];

      for (const where of ['path', 'query']) {
        const params = op.parameters.filter((p: any) => p.in === where);
        if (params.length) {
          const req = params.filter((p: any) => p.required).map((p: any) => p.name);
          properties[where] = {
            type: 'object',
            additionalProperties: false,
            properties: Object.fromEntries(params.map((p: any) => [p.name, p.schema])),
            required: req,
          };
          if (req.length) {
            required.push(where);
          }
        }
      }

      if (op.requestBody) {
        properties.body = op.requestBody.content['application/json'].schema;
        required.push('body');
      }
      const keyed = op.parameters.some((p: any) => p.name === 'Idempotency-Key');
      if (keyed) {
        properties.idempotency_key = idempotencyKeySchema;
      }
      const preview = op.security?.some((s: any) => s.previewToken);
      if (preview) {
        properties.preview_token = { type: 'string', minLength: 1 };
        required.push('preview_token');
      }

      const inputSchema = { type: 'object', properties, required, additionalProperties: false };
      const readOnly = method === 'get' || op['x-read-only'] === true;
      const definition = {
        name,
        description:
          op.summary + (op['x-required-scope'] ? ` Requires ${op['x-required-scope']}.` : ''),
        inputSchema,
        annotations: {
          readOnlyHint: readOnly,
          destructiveHint: !readOnly,
          // Without a caller-supplied key, a repeated POST is a new write.
          idempotentHint: readOnly || method === 'put' || method === 'delete',
          openWorldHint: true,
        },
      };
      if (catalog.has(name)) {
        throw new Error(`Duplicate MCP tool ${name}`);
      }
      catalog.set(name, {
        definition,
        path,
        method,
        preview,
        keyed,
        editorial: editorial === true,
        group,
        // Delivery forwards the caller's credential: it can unlock authenticated/private
        // published models but never drafts. Only strictly anonymous operations drop it.
        public: op.security?.length === 0 && op['x-delivery'] !== true,
        validate: lazyValidator(inputSchema),
      });
    }
  }

  // The legacy seed parameter is deliberately not trusted for discovery. Grants
  // and contracts must come from the configured credential on every refresh.
  let dynamic = new Map<string, any>();
  let fingerprint = '';
  let knownModels: Spec[] = [];
  let tail: Promise<unknown> = Promise.resolve();

  const notify = async () => {
    try {
      await server.sendToolListChanged();
    } catch {
      /* Discovery will retry on the next list request. */
    }
  };

  const refresh = () => {
    const run = tail.then(async () => {
      try {
        const response = await client.raw('get', '/v1/models');
        if (!Array.isArray(response.items)) {
          throw new Error('Invalid model list');
        }
        const next = new Map<string, any>();
        const contracts = response.items
          .map((model: Spec) => ({
            model: model.id,
            version: model.version,
            schema_fingerprint: hash(canonicalJson(model.schema)),
          }))
          .sort((a: Spec, b: Spec) => a.model.localeCompare(b.model));

        const nextFingerprint = JSON.stringify(contracts);
        const changed = fingerprint !== nextFingerprint;
        if (!changed) {
          return {
            changed: false,
            models: knownModels,
            model_tools: options.profile !== 'editorial',
          };
        }

        for (const model of options.profile === 'editorial' ? [] : response.items) {
          const name = `create_content_${model.id}`;
          const inputSchema = {
            type: 'object',
            additionalProperties: false,
            required: ['body'],
            properties: {
              body: {
                type: 'object',
                additionalProperties: false,
                required: ['data'],
                properties: {
                  id: { type: 'string' },
                  data: model.schema,
                },
              },
              idempotency_key: idempotencyKeySchema,
            },
          };
          // A fresh validator permits independent model schemas with the same $id.
          const validator = new Ajv2020({ strict: false });
          (addFormats as any)(validator);
          next.set(name, {
            definition: {
              name,
              description: `Create a draft ${model.id} using schema version ${model.version}. Publication is separate.`,
              inputSchema,
              _meta: contracts.find((c: Spec) => c.model === model.id),
              annotations: {
                readOnlyHint: false,
                destructiveHint: false,
                idempotentHint: false,
                openWorldHint: true,
              },
            },
            path: '/v1/entries',
            method: 'post',
            keyed: true,
            model: model.id,
            validate: lazyValidator(inputSchema, validator),
          });
        }

        dynamic = next;
        knownModels = contracts;
        fingerprint = nextFingerprint;
        if (changed) {
          await notify();
        }
        return { changed, models: knownModels, model_tools: options.profile !== 'editorial' };
      } catch (error) {
        const changed = dynamic.size > 0 || knownModels.length > 0;
        dynamic = new Map();
        knownModels = [];
        fingerprint = '';
        if (changed) {
          await notify();
        }
        throw error;
      }
    });
    tail = run.catch(() => {});
    return run;
  };

  const refreshSchema = { type: 'object', properties: {}, additionalProperties: false };
  catalog.set('refresh_cms_schema', {
    editorial: true,
    definition: {
      name: 'refresh_cms_schema',
      description:
        'Refresh authorized model contracts without restarting. Returns current versions and SHA-256 schema fingerprints. Requires content:read.',
      inputSchema: refreshSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    validate: lazyValidator(refreshSchema),
  });

  const discoverySchema = {
    type: 'object',
    additionalProperties: false,
    properties: { group: { type: 'string', enum: Object.keys(mcpGroups) } },
  };
  catalog.set('discover_cms_tools', {
    editorial: true,
    definition: {
      name: 'discover_cms_tools',
      description: options.stateless
        ? 'List CMS tool groups. Supply a group to receive its full tool definitions; call those tools directly by name. Grants are still enforced by the API.'
        : 'List CMS tool groups. Supply a group to expose its tools in the editorial profile, replacing the previous extra group. Base editorial tools stay available. Re-list tools after selecting; grants are still enforced by the API.',
      inputSchema: discoverySchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    validate: lazyValidator(discoverySchema),
  });

  server.setRequestHandler(ListToolsRequestSchema, async () => {
    let refreshError;
    // Editorial lists no model-derived tools, so a refresh would only cost a request.
    if (options.profile !== 'editorial') {
      try {
        await refresh();
      } catch (error) {
        refreshError = failure(error);
      }
    }
    return {
      tools: [...catalog.values()]
        .filter(listed)
        .concat([...dynamic.values()])
        .map(t => t.definition),
      ...(refreshError ? { _meta: { schema_refresh_error: refreshError } } : {}),
    };
  });

  server.setRequestHandler(CallToolRequestSchema, async (request: CallToolRequest) => {
    const name = request.params.name;
    const args = request.params.arguments ?? {};
    try {
      if (name.startsWith('create_content_')) {
        await refresh();
      }
      const tool = catalog.get(name) ?? dynamic.get(name);
      if (!tool || (!tool.model && !callable(tool))) {
        throw new CMSApiError(
          404,
          'unknown_tool',
          'Unknown or unloaded CMS tool; use discover_cms_tools to load its group',
        );
      }
      if (!tool.validate(args)) {
        throw new CMSApiError(
          422,
          'invalid_arguments',
          'Tool arguments do not match the API contract',
          tool.validate.errors,
        );
      }
      if (name === 'discover_cms_tools') {
        const group = args.group as McpGroup | undefined;
        if (group && activeGroup !== group && !options.stateless) {
          activeGroup = group;
          if (options.profile === 'editorial') {
            await notify();
          }
        }
        const result = {
          active_group: activeGroup ?? null,
          groups: Object.entries(mcpGroups).map(([id, description]) => ({ id, description })),
          ...(group
            ? {
                tools: [...catalog.values()]
                  .filter(t => t.group === group)
                  .map(t =>
                    options.stateless
                      ? t.definition
                      : { name: t.definition.name, description: t.definition.description },
                  ),
              }
            : {}),
        };
        return {
          content: [{ type: 'text', text: JSON.stringify(result) }],
          structuredContent: result,
        };
      }
      if (name === 'refresh_cms_schema') {
        const result = await refresh();
        return {
          content: [{ type: 'text', text: JSON.stringify(result) }],
          structuredContent: result,
        };
      }

      const result = await client.raw(tool.method, tool.path, {
        path: args.path as any,
        query: args.query as any,
        body: tool.model ? { ...(args.body as any), model: tool.model } : args.body,
        idempotencyKey: tool.keyed
          ? ((args.idempotency_key as string | undefined) ?? randomUUID())
          : undefined,
        token: tool.preview ? (args.preview_token as string) : tool.public ? null : undefined,
      });

      let refreshError;
      if (
        tool.method === 'post' &&
        ['/v1/models', '/v1/models/{id}/versions', '/v1/environment/import'].includes(tool.path)
      ) {
        try {
          await refresh();
        } catch (error) {
          refreshError = failure(error);
        }
      }
      // A successful mutation receipt stays successful even if discovery fails.
      return {
        content: [{ type: 'text', text: JSON.stringify(result) }],
        structuredContent: result,
        ...(refreshError ? { _meta: { schema_refresh_error: refreshError } } : {}),
      };
    } catch (error) {
      const body = { error: failure(error) };
      return {
        isError: true,
        content: [{ type: 'text', text: JSON.stringify(body) }],
        structuredContent: body,
      };
    }
  });

  return server;
}
