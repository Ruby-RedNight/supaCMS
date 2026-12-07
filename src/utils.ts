import type { Context } from 'hono';
import { ApiError } from './errors.js';
import { canonicalJson } from './pure.js';
import { id, integer } from './validation.js';

export { canonicalJson };

export const text = { type: 'string' };
export const number = { type: 'integer', minimum: 1 };
export const json = { type: 'object', additionalProperties: true };

export const patchSchema = {
  type: 'array',
  minItems: 1,
  maxItems: 100,
  items: {
    type: 'object',
    additionalProperties: false,
    required: ['op', 'path'],
    properties: {
      op: { enum: ['test', 'set', 'unset', 'insert', 'move'] },
      path: text,
      value: {},
      key: text,
      before: text,
      after: text,
    },
  },
};

function parseQueryInt(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw === '') {
    return fallback;
  }
  return raw.trim() === '' ? Number.NaN : Number(raw);
}

export function parseCursor(c: Context, defaultLimit = 25): { after: string; limit: number } {
  const rawAfter = c.req.query('after');
  return {
    after: rawAfter ? id(rawAfter) : '',
    limit: integer(parseQueryInt(c.req.query('limit'), defaultLimit), 'limit', 1, 100),
  };
}

export function parseIntCursor(c: Context, defaultLimit = 25): { after: number; limit: number } {
  return {
    after: integer(parseQueryInt(c.req.query('after'), 0), 'after', 0, Number.MAX_SAFE_INTEGER),
    limit: integer(parseQueryInt(c.req.query('limit'), defaultLimit), 'limit', 1, 100),
  };
}

export function paginate<T extends Record<string, any>>(
  rows: T[],
  limit: number,
  cursorKey: string,
): { items: T[]; next_cursor: any } {
  return {
    items: rows.slice(0, limit),
    next_cursor: rows.length > limit ? rows[limit - 1][cursorKey] : null,
  };
}

export function localeCode(value: unknown): string {
  if (typeof value !== 'string' || !/^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,3}$/.test(value)) {
    throw new ApiError(422, 'invalid_locale', 'Use a BCP 47 language tag, for example en or pt-BR');
  }
  return value;
}
