import spec from '../../public/openapi.json';
export type ApiSchema = {
  $ref?: string;
  type?: string | string[];
  enum?: unknown[];
  const?: unknown;
  allOf?: ApiSchema[];
  oneOf?: ApiSchema[];
  anyOf?: ApiSchema[];
  required?: string[];
  properties?: Record<string, ApiSchema | undefined>;
  items?: ApiSchema;
  minimum?: number;
  maximum?: number;
  description?: string;
  format?: string;
  additionalProperties?: boolean | ApiSchema;
};
type Payload = { content: { 'application/json': { schema: ApiSchema } } };
type Operation = {
  operationId: string;
  summary: string;
  security?: Record<string, string[] | undefined>[];
  parameters: {
    name: string;
    in: string;
    schema: ApiSchema;
    required?: boolean;
  }[];
  requestBody?: Payload;
  responses: { '200': Payload };
  'x-required-scope'?: string;
  'x-read-only'?: boolean;
};
export const apiSpec: {
  paths: Record<string, Record<string, Operation>>;
  components: { schemas: Record<string, ApiSchema> };
} = spec;
export const operations = Object.entries(apiSpec.paths).flatMap(
  ([path, methods]) =>
    Object.entries(methods)
      .filter(([method]) =>
        ['get', 'post', 'put', 'patch', 'delete'].includes(method),
      )
      .map(([method, op]) => ({
        path,
        method: method.toUpperCase(),
        ...op,
        group: path.split('/')[2],
      })),
);
export function resolveSchema(schema?: ApiSchema): ApiSchema {
  if (!schema) return {};
  if (schema.$ref?.startsWith('#/components/schemas/'))
    return apiSpec.components.schemas[schema.$ref.split('/').at(-1)!] ?? schema;
  return schema;
}
export function schemaExample(raw?: ApiSchema, depth = 0): unknown {
  const s = resolveSchema(raw);
  if (depth > 4) return {};
  if (s.const !== undefined) return s.const;
  if (s.enum) return s.enum[0];
  if (s.oneOf || s.anyOf)
    return schemaExample((s.oneOf ?? s.anyOf ?? [])[0], depth + 1);
  if (s.type === 'object' || s.properties)
    return Object.fromEntries(
      Object.entries(s.properties ?? {})
        .filter(([key]) => !s.required || s.required.includes(key))
        .map(([key, v]) => [key, schemaExample(v, depth + 1)]),
    );
  if (s.type === 'array') return [schemaExample(s.items, depth + 1)];
  if (s.type === 'integer' || s.type === 'number') return s.minimum ?? 1;
  if (s.type === 'boolean') return false;
  if (Array.isArray(s.type) && s.type.includes('null')) return null;
  return s.format === 'date-time'
    ? '2030-06-01T14:00:00Z'
    : s.format === 'uuid'
      ? '11111111-1111-4111-8111-111111111111'
      : 'example';
}
export function requestCode(
  op: (typeof operations)[number],
  body: string,
  language: string,
) {
  const path = op.path.replace(/\{[^}]+\}/g, 'ENTRY_ID');
  const auth = op.security?.length ? 'Authorization: Bearer $CMS_TOKEN' : null;
  const idem = op.parameters.some((p) => p.name === 'Idempotency-Key');
  if (language === 'fetch')
    return `const response = await fetch(cmsUrl + ${JSON.stringify(path)}, {\n  method: '${op.method}',\n  headers: {${auth ? '\n    Authorization: `Bearer ${cmsToken}`,' : ''}${body ? "\n    'Content-Type': 'application/json'," : ''}${idem ? "\n    'Idempotency-Key': 'unique-operation-1'," : ''}\n  },${body ? '\n  body: JSON.stringify(' + body + '),' : ''}\n});\nconst result = await response.json();\nif (!response.ok) throw new Error(JSON.stringify(result.error));`;
  const parts = [`curl -sS -X ${op.method} "$CMS_URL${path}"`];
  if (auth)
    parts.push(
      `-H '${auth}'`.replace(
        "'Authorization: Bearer $CMS_TOKEN'",
        '"Authorization: Bearer $CMS_TOKEN"',
      ),
    );
  if (idem) parts.push("-H 'Idempotency-Key: unique-operation-1'");
  if (body) {
    parts.push("-H 'Content-Type: application/json'");
    parts.push("--data '" + body.replace(/'/g, "'\\''") + "'");
  }
  return parts.join(' \\\n  ');
}
