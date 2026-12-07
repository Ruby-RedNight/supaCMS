export type RichTextBlock = {
  _type: 'block'; _key: string; style: string; listItem?: 'bullet' | 'number'; level?: number;
  children: {_type: 'span'; _key: string; text: string; marks: string[]}[];
  markDefs: ({_key: string; kind: 'external'; href: string} | {_key: string; kind: 'internal'; entry: string; fragment?: string})[];
};
const escape = (text: string) => text.replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
function safeHref(value: string): string | undefined {
  if (/[\s\u0000-\u001f\u007f\\]/u.test(value)) return undefined;
  if (value.startsWith('/') && !value.startsWith('//')) return value;
  try {const url = new URL(value); if (['http:', 'https:', 'mailto:', 'tel:'].includes(url.protocol) && !url.username && !url.password) return url.href;} catch {}
  return undefined;
}
/** Escaped HTML with allowlisted tags and URLs; raw HTML in spans is always text.
 * Internal links require a caller-supplied resolver for the current content perspective.
 */
export function renderRichText(blocks: readonly RichTextBlock[], options: {
  source?: {entry: string; field?: string};
  resolveLink?: (entry: string) => string | undefined;
} = {}): string {
  const decorators: Record<string, string> = {strong:'strong', em:'em', code:'code', underline:'u', 'strike-through':'s'};
  // Stack list containers so Portable Text list depth and list type are preserved.
  const lists: {tag: 'ul' | 'ol'; openItem: boolean}[] = [];
  let html = '';
  const close = () => {const list = lists.pop()!; html += (list.openItem ? '</li>' : '') + `</${list.tag}>`;};
  for (const block of blocks) {
    let spans = '';
    for (const span of block.children) {
      let text = escape(span.text);
      for (const mark of span.marks) {
        const tag = Object.hasOwn(decorators, mark) ? decorators[mark] : undefined;
        if (tag) {text = `<${tag}>${text}</${tag}>`; continue;}
        const link = block.markDefs.find(def => def._key === mark);
        if (!link) continue;
        const path = link.kind === 'external' ? link.href : options.resolveLink?.(link.entry);
        const href = path && safeHref(path + (link.kind === 'internal' && link.fragment ? '#' + encodeURIComponent(link.fragment) : ''));
        if (href) text = `<a href="${escape(href)}">${text}</a>`;
      }
      spans += text;
    }
    const source = options.source ? ` data-cms-entry="${escape(options.source.entry)}" data-cms-field="${escape((options.source.field ?? '/body') + '/@' + block._key)}"` : '';
    if (block.listItem) {
      const tag = block.listItem === 'number' ? 'ol' : 'ul';
      const depth = Math.max(1, Math.min(6, Math.trunc(block.level ?? 1)));
      while (lists.length > depth) close();
      if (lists.length === depth && lists.at(-1)!.tag !== tag) close();
      while (lists.length < depth) {
        if (lists.length && !lists.at(-1)!.openItem) {html += '<li>'; lists.at(-1)!.openItem = true;}
        html += `<${tag}>`; lists.push({tag, openItem:false});
      }
      if (lists.at(-1)!.openItem) html += '</li>';
      html += `<li${source}>${spans}`; lists.at(-1)!.openItem = true;
    } else {
      while (lists.length) close();
      const tag = ['h1','h2','h3','blockquote'].includes(block.style) ? block.style : 'p';
      html += `<${tag}${source}>${spans}</${tag}>`;
    }
  }
  while (lists.length) close();
  return html;
}
