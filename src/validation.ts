import { Ajv2020 } from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { ApiError } from './errors.js';

type SchemaValidator = ReturnType<Ajv2020['compile']>;

const SCHEMA_CACHE_MAX = 256;
const FORBIDDEN_KEYWORDS = new Set([
  'pattern',
  'patternProperties',
  '$dynamicRef',
  '$recursiveRef',
]);
const CMS_MARKER_KEYWORDS = [
  'x-cms-link',
  'x-cms-richtext',
  'x-cms-path',
  'x-cms-keyed',
  'x-cms-ui',
] as const;

const schemaCache = new Map<string, SchemaValidator>();
let cacheHits = 0;
let cacheMisses = 0;
let cacheEvictions = 0;

export function getSchemaCacheStats() {
  return {
    size: schemaCache.size,
    maxSize: SCHEMA_CACHE_MAX,
    hits: cacheHits,
    misses: cacheMisses,
    evictions: cacheEvictions,
  };
}

export function clearSchemaCache() {
  schemaCache.clear();
  cacheHits = 0;
  cacheMisses = 0;
  cacheEvictions = 0;
}

export function object(value: unknown): Record<string, any> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new ApiError(422, 'invalid_body', 'Expected a JSON object');
  }
  return value as Record<string, any>;
}

export function fields(body: Record<string, unknown>, allowed: string[]) {
  const unknown = Object.keys(body).filter(k => !allowed.includes(k));
  if (unknown.length) {
    throw new ApiError(422, 'unknown_fields', 'Unknown request fields', unknown);
  }
}

export function id(value: unknown): string {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/.test(value)) {
    throw new ApiError(
      422,
      'invalid_id',
      'IDs must be 1–80 letters, numbers, underscores or hyphens',
    );
  }
  return value;
}

export const INT4_MAX = 2_147_483_647;

export function integer(value: unknown, name: string, min = 1, max = INT4_MAX): number {
  if (!Number.isSafeInteger(value) || (value as number) < min || (value as number) > max) {
    throw new ApiError(
      422,
      'invalid_integer',
      `${name} must be an integer between ${min} and ${max}`,
    );
  }
  return value as number;
}

function cacheValidator(cacheKey: string, validator: SchemaValidator) {
  if (schemaCache.size >= SCHEMA_CACHE_MAX) {
    const oldestKey = schemaCache.keys().next().value;
    if (oldestKey !== undefined) {
      schemaCache.delete(oldestKey);
      cacheEvictions++;
    }
  }
  schemaCache.set(cacheKey, validator);
}

// Fresh, bounded validators prevent user schemas from polluting a global registry.
// Local definitions support reusable structured blocks. External refs and regexes
// are deliberately excluded from this first profile to bound untrusted work.
export function compileSchema(input: unknown, contextualBranch = false) {
  const schema = object(input);
  if (schema.type !== 'object') {
    throw new ApiError(422, 'invalid_schema', 'The content schema must have type object');
  }

  const serialized = JSON.stringify(schema);
  if (serialized.length > 32_000) {
    throw new ApiError(422, 'invalid_schema', 'Schema exceeds 32 KB');
  }

  const cacheKey = `${contextualBranch ? 'branch' : 'root'}:${serialized}`;
  const cached = schemaCache.get(cacheKey);
  if (cached) {
    schemaCache.delete(cacheKey);
    schemaCache.set(cacheKey, cached);
    cacheHits++;
    return cached;
  }

  cacheMisses++;

  let nodes = 0;
  const walk = (v: any, depth: number) => {
    if (++nodes > 2000 || depth > 24) {
      throw new ApiError(422, 'invalid_schema', 'Schema is too complex');
    }
    if (v && typeof v === 'object') {
      for (const [k, item] of Object.entries(v)) {
        if (FORBIDDEN_KEYWORDS.has(k)) {
          throw new ApiError(
            422,
            'unsupported_schema_keyword',
            `${k} is not supported in this schema profile`,
          );
        }
        if (k === '$ref' && (typeof item !== 'string' || !item.startsWith('#/$defs/'))) {
          throw new ApiError(422, 'invalid_schema', 'Only local $defs references are supported');
        }
        walk(item, depth + 1);
      }
    }
  };
  walk(schema, 0);

  // Reject recursive reference graphs in this bounded MVP profile. This also
  // rejects non-progressing self references that could recurse during validation.
  let expansions = 0;
  const expand = (v: any, stack: string[], depth: number) => {
    if (++expansions > 20000 || depth > 24) {
      throw new ApiError(422, 'invalid_schema', 'Reference expansion exceeds the complexity limit');
    }
    if (!v || typeof v !== 'object') {
      return;
    }
    if (typeof v.$ref === 'string') {
      if (stack.includes(v.$ref)) {
        throw new ApiError(422, 'invalid_schema', 'Recursive schemas are not supported');
      }
      const target = v.$ref
        .slice(2)
        .split('/')
        .reduce(
          (node: any, key: string) => node?.[key.replace(/~1/g, '/').replace(/~0/g, '~')],
          schema,
        );
      if (target === undefined) {
        throw new ApiError(422, 'invalid_schema', 'Unresolved local reference');
      }
      expand(target, [...stack, v.$ref], depth + 1);
    }
    for (const item of Object.values(v)) {
      expand(item, stack, depth + 1);
    }
  };
  expand(schema, [], 0);

  try {
    const ajv = new Ajv2020({
      allErrors: false,
      strict: !contextualBranch,
      validateFormats: true,
    });
    for (const keyword of CMS_MARKER_KEYWORDS) {
      ajv.addKeyword({ keyword, valid: true });
    }
    ajv.addKeyword({ keyword: 'x-cms-reference', schemaType: 'string', valid: true });
    ajv.addKeyword({ keyword: 'x-cms-asset', schemaType: 'boolean', valid: true });
    (addFormats as unknown as (a: Ajv2020) => void)(ajv);

    const validator = ajv.compile(schema);
    cacheValidator(cacheKey, validator);
    return validator;
  } catch (error) {
    throw new ApiError(422, 'invalid_schema', String(error));
  }
}

export function validateData(schema: unknown, data: unknown) {
  object(data);
  const validate = compileSchema(schema);
  if (!validate(data)) {
    throw new ApiError(
      422,
      'validation_failed',
      'Content does not match its model',
      validate.errors,
    );
  }
}
