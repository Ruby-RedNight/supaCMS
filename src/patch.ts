import { isDeepStrictEqual } from 'node:util';
import { ApiError } from './errors.js';
import { fields, object } from './validation.js';

export function pointer(path: unknown): string[] {
  if (typeof path !== 'string' || !path.startsWith('/') || path.length > 1000) {
    throw new ApiError(422, 'invalid_path', 'Use a non-root JSON pointer');
  }
  const keys = path
    .slice(1)
    .split('/')
    .map(k => {
      if (/~(?:[^01]|$)/.test(k)) {
        throw new ApiError(422, 'invalid_path', 'Invalid JSON pointer escape');
      }
      return k.replace(/~1/g, '/').replace(/~0/g, '~');
    });
  if (keys.length > 24 || keys.some(k => ['__proto__', 'prototype', 'constructor'].includes(k))) {
    throw new ApiError(422, 'invalid_path', 'Unsafe or excessively deep path');
  }
  return keys;
}

function keyFor(parent: any, key: string) {
  if (!parent || typeof parent !== 'object') {
    throw new ApiError(422, 'missing_path', 'Patch parent does not exist');
  }
  if (Array.isArray(parent)) {
    if (key.startsWith('@')) {
      const index = parent.findIndex(v => v?._key === key.slice(1));
      if (index < 0) {
        throw new ApiError(409, 'missing_block', 'Stable block ID no longer exists');
      }
      return index;
    }
    if (!/^(0|[1-9][0-9]*)$/.test(key) || Number(key) >= parent.length) {
      throw new ApiError(422, 'invalid_index', 'Use an existing array index or @stable-key');
    }
    return Number(key);
  }
  return key;
}

export function valueAt(data: unknown, path: unknown) {
  let value: any = data;
  for (const key of pointer(path)) {
    if (!value || typeof value !== 'object') {
      return undefined;
    }
    if (
      Array.isArray(value) &&
      ((!key.startsWith('@') && (!/^(0|[1-9][0-9]*)$/.test(key) || Number(key) >= value.length)) ||
        (key.startsWith('@') && !value.some((v: any) => v?._key === key.slice(1))))
    ) {
      return undefined;
    }
    const k = keyFor(value, key);
    if (!Object.hasOwn(value, k)) {
      return undefined;
    }
    value = value[k];
  }
  return value;
}

function location(data: any, path: unknown) {
  const keys = pointer(path);
  let parent = data;
  for (const part of keys.slice(0, -1)) {
    const key = keyFor(parent, part);
    if (!Object.hasOwn(parent, key)) {
      throw new ApiError(422, 'missing_path', 'Patch parent does not exist');
    }
    parent = parent[key];
  }
  return { parent, key: keyFor(parent, keys.at(-1)!) };
}

export function applyPatch(input: unknown, operations: unknown) {
  const result = structuredClone(object(input));
  if (!Array.isArray(operations) || !operations.length || operations.length > 100) {
    throw new ApiError(422, 'invalid_patch', 'Use 1–100 patch operations');
  }

  for (const raw of operations) {
    const op = object(raw);
    fields(op, ['op', 'path', 'value', 'key', 'before', 'after']);
    const { parent, key } = location(result, op.path);

    if (op.op === 'test') {
      if (!Object.hasOwn(op, 'value')) {
        throw new ApiError(422, 'missing_value', 'test requires value');
      }
      if (!isDeepStrictEqual(parent[key], op.value)) {
        throw new ApiError(409, 'patch_test_failed', 'Patch precondition failed', {
          path: op.path,
        });
      }
    } else if (op.op === 'set') {
      if (!Object.hasOwn(op, 'value')) {
        throw new ApiError(422, 'missing_value', 'set requires value');
      }
      parent[key] = structuredClone(op.value);
    } else if (op.op === 'unset') {
      if (!Object.hasOwn(parent, key)) {
        throw new ApiError(422, 'missing_path', 'Cannot remove a missing field');
      }
      if (Array.isArray(parent)) {
        parent.splice(Number(key), 1);
      } else {
        delete parent[key];
      }
    } else if (op.op === 'insert' || op.op === 'move') {
      const array = parent[key];
      if (!Array.isArray(array)) {
        throw new ApiError(422, 'invalid_array', 'insert/move path must point to an array');
      }
      if (op.before !== undefined && op.after !== undefined) {
        throw new ApiError(422, 'invalid_anchor', 'Choose before or after');
      }

      let value = structuredClone(op.value);
      if (op.op === 'move') {
        const from = array.findIndex((v: any) => v?._key === op.key);
        if (typeof op.key !== 'string' || from < 0) {
          throw new ApiError(409, 'missing_block', 'Block to move does not exist');
        }
        if (op.key === op.before || op.key === op.after) {
          throw new ApiError(422, 'invalid_anchor', 'Cannot move a block relative to itself');
        }
        value = array.splice(from, 1)[0];
      }

      if (!value || typeof value !== 'object' || typeof value._key !== 'string' || !value._key) {
        throw new ApiError(422, 'stable_key_required', 'Inserted blocks require a stable _key');
      }
      if (array.some((v: any) => v?._key === value._key)) {
        throw new ApiError(409, 'duplicate_block_key', 'Block key already exists');
      }

      const anchor = op.before ?? op.after;
      let index = array.length;
      if (anchor !== undefined) {
        index = array.findIndex((v: any) => v?._key === anchor);
        if (index < 0) {
          throw new ApiError(409, 'missing_block', 'Anchor block no longer exists');
        }
        if (op.after !== undefined) {
          index++;
        }
      }
      array.splice(index, 0, value);
    } else {
      throw new ApiError(422, 'invalid_patch_operation', 'Use test, set, unset, insert, or move');
    }
  }

  return result;
}
