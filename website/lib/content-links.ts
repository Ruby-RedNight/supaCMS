export type ContentLink = { _type: 'link'; _key?: string } & (
  | { kind: 'internal'; entry: string; fragment?: string }
  | { kind: 'external'; href: string }
);
export type TextBlock = {
  _type: 'block';
  _key: string;
  style?: string;
  children: { _type: 'span'; _key: string; text: string; marks: string[] }[];
  markDefs: ContentLink[];
};
export function externalHref(value: string): string | null {
  try {
    if (/\s/.test(value) || Array.from(value).some((c) => c.charCodeAt(0) < 32))
      return null;
    const url = new URL(value);
    return ['https:', 'http:', 'mailto:', 'tel:'].includes(url.protocol) &&
      !url.username &&
      !url.password
      ? url.href
      : null;
  } catch {
    return null;
  }
}
export function internalPath(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^\/demo\/[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value)
  );
}
export function resolveContentLink(
  link: ContentLink,
  records: { entry_id: string; data: { route?: string; slug: string } }[],
): string | null {
  if (link.kind === 'external') return externalHref(link.href);
  const target = records.find((r) => r.entry_id === link.entry);
  if (!target || !internalPath(target.data.route)) return null;
  return (
    target.data.route +
    (link.fragment ? '#' + encodeURIComponent(link.fragment) : '')
  );
}
export function validText(input: unknown): input is TextBlock[] {
  if (!Array.isArray(input) || input.length > 500) return false;
  const keys = new Set();
  return input.every((b) => {
    if (
      !b ||
      b._type !== 'block' ||
      typeof b._key !== 'string' ||
      keys.has(b._key) ||
      !Array.isArray(b.children) ||
      !Array.isArray(b.markDefs)
    )
      return false;
    keys.add(b._key);
    const annotations = new Set<string>();
    for (const d of b.markDefs) {
      if (
        !d ||
        d._type !== 'link' ||
        typeof d._key !== 'string' ||
        annotations.has(d._key)
      )
        return false;
      annotations.add(d._key);
      if (d.kind === 'external') {
        if (typeof d.href !== 'string' || !externalHref(d.href)) return false;
      } else if (
        d.kind !== 'internal' ||
        typeof d.entry !== 'string' ||
        (d.fragment !== undefined && typeof d.fragment !== 'string')
      )
        return false;
    }
    return b.children.every(
      (s: TextBlock['children'][number]) =>
        s &&
        s._type === 'span' &&
        typeof s._key === 'string' &&
        typeof s.text === 'string' &&
        Array.isArray(s.marks) &&
        s.marks.every(
          (m: string) =>
            ['strong', 'em', 'code', 'underline', 'strike-through'].includes(
              m,
            ) || annotations.has(m),
        ),
    );
  });
}

export function articlePath(data: { route?: string; slug: string }): string {
  return data.route ?? `/demo/${data.slug}`;
}
