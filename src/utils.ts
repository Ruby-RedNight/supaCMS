import { randomUUID } from 'node:crypto';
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

export function generateId(prefix: string): string {
  const safe = prefix.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 63) || 'id';
  const head = /^[a-zA-Z0-9]/.test(safe) ? safe : `id${safe}`.slice(0, 63);
  return `${head}_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
}

export function encodeTimeCursor(at: string, key: string): string {
  return Buffer.from(JSON.stringify([at, key])).toString('base64url');
}

export function decodeTimeCursor(raw: string | undefined): { at: string; id: string } | null {
  if (!raw) {
    return null;
  }
  try {
    if (raw.length > 500) {
      throw new Error('Cursor too long');
    }
    const value = JSON.parse(Buffer.from(raw, 'base64url').toString());
    if (
      !Array.isArray(value) ||
      value.length !== 2 ||
      typeof value[0] !== 'string' ||
      Number.isNaN(Date.parse(value[0]))
    ) {
      throw new Error('Cursor shape');
    }
    return { at: value[0], id: id(value[1]) };
  } catch {
    throw new ApiError(422, 'invalid_cursor', 'Invalid list cursor');
  }
}

export function timePage<T extends Record<string, any>>(
  rows: T[],
  limit: number,
  timeKey: string,
): { items: Omit<T, typeof timeKey>[]; next_cursor: string | null } {
  const page = rows.slice(0, limit);
  const last = rows.length > limit ? page.at(-1) : undefined;
  return {
    items: page.map(({ [timeKey]: _cursor, ...rest }) => rest),
    next_cursor: last ? encodeTimeCursor(String(last[timeKey]), String(last.id)) : null,
  };
}

export function queryEnum<T extends string>(
  raw: string | undefined,
  allowed: readonly T[],
  name: string,
): T | null {
  if (raw === undefined || raw === '') {
    return null;
  }
  if (!(allowed as readonly string[]).includes(raw)) {
    throw new ApiError(422, `invalid_${name}`, `${name} must be one of ${allowed.join(', ')}`);
  }
  return raw as T;
}

export function queryBoolean(raw: string | undefined, name: string): boolean | null {
  const value = queryEnum(raw, ['true', 'false'] as const, name);
  return value === null ? null : value === 'true';
}

export function optionalText(value: unknown, name: string, max = 2000): string | null {
  if (value === undefined || value === null) {
    return null;
  }
  if (typeof value !== 'string' || value.length > max) {
    throw new ApiError(
      422,
      `invalid_${name}`,
      `${name} must be a string of at most ${max} characters`,
    );
  }
  return value;
}
