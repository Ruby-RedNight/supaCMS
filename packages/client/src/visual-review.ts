// Shared by the preview and the transaction. Decisions follow the immutable
// operations in proposal order, then sorted object keys and stable block keys.
type Data = Record<string, unknown>;
type Operation = { entry: string; before: unknown; data: Data };
export type Edit = {
  entry: string;
  path: string;
  kind: 'create' | 'add' | 'remove' | 'replace' | 'reorder';
  before?: unknown;
  after?: unknown;
};
const record = (v: unknown): v is Data => !!v && typeof v === 'object' && !Array.isArray(v);
const segment = (s: string) => s.replaceAll('~', '~0').replaceAll('/', '~1');
function keyed(rows: unknown[]): rows is (Data & { _key: string })[] {
  return (
    rows.every((r): r is Data => record(r) && typeof r._key === 'string' && !!r._key) &&
    new Set(rows.map(r => r._key)).size === rows.length
  );
}

// Keep additions and retained removals anchored to their preceding sibling
// even when the reviewer chooses the other version's relative order.
function weave(order: string[], other: string[]) {
  const common = new Set(order);
  const extras = new Map<string, string[]>();
  let anchor = '';
  for (const key of other) {
    if (common.has(key)) anchor = key;
    else {
      if (!extras.has(anchor)) extras.set(anchor, []);
      extras.get(anchor)!.push(key);
    }
  }
  return ['', ...order].flatMap(k => [...(k ? [k] : []), ...(extras.get(k) ?? [])]);
}

/**
 * Project an immutable changeset into reviewable edits and accepted operations.
 * Omitted decisions show the proposal. The commit API requires a complete list.
 */
export function planReview<T extends Operation>(operations: T[], decisions?: readonly boolean[]) {
  const edits: Edit[] = [];
  const selected: T[] = [];
  for (const op of operations) {
    const start = edits.length;
    function choose(kind: Edit['kind'], path: string, before: unknown, after: unknown) {
      const index = edits.push({ entry: op.entry, kind, path, before, after }) - 1;
      return decisions?.[index] ?? true;
    }
    function visit(a: unknown, b: unknown, path: string): unknown {
      if (a === b) return a;
      if (record(a) && record(b) && a.kind === b.kind && a._type === b._type) {
        const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].sort();
        return Object.fromEntries(
          keys
            .map(k => [
              k,
              visit(
                Object.hasOwn(a, k) ? a[k] : undefined,
                Object.hasOwn(b, k) ? b[k] : undefined,
                path + '/' + segment(k),
              ),
            ])
            .filter(([, v]) => v !== undefined),
        );
      }
      // A previously absent container can receive multiple independent blocks.
      if (a === undefined && Array.isArray(b) && b.length && keyed(b)) {
        const rows = visit([], b, path) as unknown[];
        return rows.length ? rows : undefined;
      }
      if (b === undefined && Array.isArray(a) && a.length && keyed(a)) {
        const rows = visit(a, [], path) as unknown[];
        return rows.length ? rows : undefined;
      }
      if (Array.isArray(a) && Array.isArray(b)) {
        if (keyed(a) && keyed(b)) {
          const left = new Map(a.map(r => [r._key, r]));
          const right = new Map(b.map(r => [r._key, r]));
          const oldKeys = [...left.keys()],
            newKeys = [...right.keys()];
          const prev = oldKeys.filter(k => right.has(k)),
            next = newKeys.filter(k => left.has(k));
          const moved = prev.some((k, i) => k !== next[i]) && choose('reorder', path, prev, next);
          const values = new Map(
            [...new Set([...oldKeys, ...newKeys])].map(k => [
              k,
              visit(left.get(k), right.get(k), path + '/@' + segment(k)),
            ]),
          );
          return (moved ? weave(newKeys, oldKeys) : weave(oldKeys, newKeys))
            .map(k => values.get(k))
            .filter(v => v !== undefined);
        }
        if (JSON.stringify(a) === JSON.stringify(b)) return a;
      }
      return choose(a === undefined ? 'add' : b === undefined ? 'remove' : 'replace', path, a, b)
        ? b
        : a;
    }
    const data =
      op.before == null
        ? choose('create', '', undefined, op.data)
          ? op.data
          : undefined
        : (visit(op.before, op.data, '') as Data);
    if (
      data &&
      edits.length > start &&
      (!decisions || decisions.slice(start, edits.length).some(Boolean))
    )
      selected.push({ ...op, data });
  }
  return { edits, selected };
}
