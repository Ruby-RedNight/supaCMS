import { choicesFor } from './form-values.js';
export * from './layout.js';
export { compositionBlocks, compositionContainer } from './composition.js';
import { registeredBlockFields } from './registry.js';
import { renderRichText, type RichTextBlock } from './richtext.js';
import type { ContentClient, Entry } from './sdk.js';
import type { RegisteredBlock } from './registry.js';
import { siteHref } from './site-blocks.js';
import { fieldSource } from './studio.js';
export {
  siteBlocks,
  siteBlockRegistry,
  headerMenuSchema,
  destinationSchema,
} from './site-blocks.js';

type Page = Pick<Entry, 'id' | 'data' | 'revision'>;
export type SiteBlockOptions = {
  /** A same-origin path. Pass false to disable collection. */
  formAction?: string | false;
  /** Override delivery URLs for a public CDN or image transformation service. */
  assetUrl?: (id: string) => string | Promise<string>;
  /** Trusted HTML from the host's own block renderer for other block types. */
  renderCustom?: (block: RegisteredBlock) => string | Promise<string>;
  currentUrl?: string;
  /** Override the canonical route for a visible linked entry. */
  entryUrl?: (entry: Entry) => string | null | undefined;
  /** Enable per-block anchor links with a unique prefix for this container. */
  anchorPrefix?: string;
  /** Optional saved field schema for custom block fallback rendering. */
  schema?: { items?: unknown };
  /** Disable navigation and submissions while editing. */
  editing?: boolean;
};
const esc = (s: unknown) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );
function rows(value: unknown): RegisteredBlock[] {
  return Array.isArray(value)
    ? value
        .filter(
          r =>
            r &&
            typeof r._key === 'string' &&
            (typeof r.kind === 'string' || (r.kind === undefined && typeof r.text === 'string')),
        )
        .map(r => (r.kind ? r : { ...r, kind: 'text' }))
    : [];
}
function link(item: RegisteredBlock, state: { currentUrl?: string }) {
  const { currentUrl } = state;
  const href = siteHref(item.href);
  if (!href) return `<span>${esc(item.label)}</span>`;
  const current = currentUrl && new URL(href, currentUrl).href === new URL(currentUrl).href;
  if (current) state.currentUrl = undefined;
  return `<a href="${esc(href)}"${current ? ' aria-current="page"' : ''}${item.target === '_blank' ? ' target="_blank" rel="noopener noreferrer"' : ''}>${esc(item.label)}</a>`;
}
function input(f: RegisteredBlock) {
  const name = `name="answer.${esc(f._key)}"${f.required ? ' required' : ''}${f.autocomplete ? ` autocomplete="${esc(f.autocomplete)}"` : ''}`;
  const label =
    esc(f.label) + (f.required ? ' *' : '') + (f.hint ? `<small>${esc(f.hint)}</small>` : '');
  const child = `data-child="${esc(f._key)}"`;
  const wrap = (control: string) => `<label ${child}>${label}${control}</label>`;
  if (f.type === 'radio' || f.type === 'select') {
    const options = choicesFor(f).map(esc);
    if (!options.length) return `<p ${child}>${label} — Configure choices to use this field.</p>`;
    if (f.type === 'radio')
      return `<fieldset ${child}><legend>${label}</legend>${options.map(item => `<label><input type="radio" ${name} value="${item}">${item}</label>`).join('')}</fieldset>`;
    return wrap(
      `<select ${name}><option value="">Choose an option</option>${options.map(item => `<option value="${item}">${item}</option>`).join('')}</select>`,
    );
  }
  if (f.type === 'textarea') return wrap(`<textarea ${name} rows="4" maxlength="4000"></textarea>`);
  if (f.type === 'checkbox') return wrap(`<input type="checkbox" ${name} value="yes">`);
  if (f.type === 'number') return wrap(`<input type="number" ${name} step="any">`);
  if (f.type === 'date')
    return wrap(`<input type="date" ${name} min="0001-01-01" max="9999-12-31">`);
  const type = f.type === 'email' || f.type === 'tel' ? f.type : 'text';
  return wrap(`<input type="${type}" ${name} maxlength="254">`);
}
function form(row: RegisteredBlock, page: Page, field: string, action: string | false) {
  const fields = rows(row.fields).map(input).join('');
  const heading = `<h2>${esc(row.heading)}</h2>`;
  if (!action)
    return `<fieldset disabled>${heading}<div data-slot="fields">${fields}</div><button disabled type="button">${esc(row.submitLabel)}</button></fieldset>`;
  if (!action.startsWith('/') || !siteHref(action)) throw new Error('Use a same-origin form path.');
  return `<form method="post" action="${esc(action)}" aria-label="${esc(row.heading)}">${heading}
 <input type="hidden" name="page" value="${esc(page.id)}">
 <input type="hidden" name="field" value="${esc(field)}">
 <input type="hidden" name="block" value="${esc(row._key)}">
 <input type="hidden" name="revision" value="${esc(page.revision)}">
 ${fields}<button type="submit">${esc(row.submitLabel)}</button><div role="status"></div></form>`;
}

/** Render a registered container with native HTML, on a server or in a browser. */
export async function renderSiteBlocks(
  content: ContentClient,
  page: Page,
  field: string,
  options: SiteBlockOptions = {},
): Promise<string> {
  const assets = new Map<string, Promise<string>>();
  async function image(id: string) {
    if (!assets.has(id))
      assets.set(
        id,
        options.assetUrl
          ? Promise.resolve(options.assetUrl(id))
          : content.asset(id).then(r => r.url),
      );
    const url = await assets.get(id);
    if (
      !url ||
      !siteHref(url) ||
      !['http:', 'https:'].includes(new URL(url, 'https://site.invalid').protocol)
    )
      throw new Error('Invalid image URL');
    return esc(url);
  }
  const entries = new Map<string, Promise<Entry>>();
  function entry(id: string) {
    if (!entries.has(id)) entries.set(id, content.get(id));
    return entries.get(id)!;
  }
  async function photo(id: unknown, alt: unknown) {
    return typeof id === 'string' && id ? `<img src="${await image(id)}" alt="${esc(alt)}">` : '';
  }
  async function section(row: RegisteredBlock) {
    const href = siteHref(row.href);
    const body =
      row.kind === 'quote'
        ? `<blockquote>${esc(row.body)}</blockquote>${row.heading ? `<cite>${esc(row.heading)}</cite>` : ''}`
        : `${row.heading ? `<h2>${esc(row.heading)}</h2>` : ''}${row.body ? `<p>${esc(row.body)}</p>` : ''}`;
    return `<section data-tone="${esc(row.tone)}">${await photo(row.image, row.alt)}${body}${!options.editing && href && row.linkLabel ? `<a href="${esc(href)}">${esc(row.linkLabel)}</a>` : ''}</section>`;
  }
  async function resolveLink(item: RegisteredBlock) {
    const inert = { ...item, href: undefined };
    if (options.editing) return inert;
    const target = item.href;
    if (!target || typeof target !== 'object' || !('entry' in target)) return item;
    if (
      !('_type' in target) ||
      target._type !== 'link' ||
      !('kind' in target) ||
      target.kind !== 'internal' ||
      typeof target.entry !== 'string' ||
      !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/.test(target.entry)
    )
      return inert;
    let linked: Entry;
    try {
      linked = await entry(target.entry);
    } catch {
      return inert;
    }
    const path = siteHref(options.entryUrl ? options.entryUrl(linked) : linked.url);
    if (!path) return inert;
    const fragment = 'fragment' in target && typeof target.fragment === 'string' && target.fragment;
    return {
      ...item,
      href: fragment ? path.split('#')[0] + '#' + encodeURIComponent(fragment) : path,
    };
  }
  async function anchor(item: RegisteredBlock) {
    return link(await resolveLink(item), { currentUrl: options.currentUrl });
  }
  async function generic(row: RegisteredBlock) {
    const def = registeredBlockFields(options.schema?.items, row.kind);
    if (!def) return '';
    const fields = await Promise.all(
      Object.entries(def.fields).map(async ([name, schema]) => {
        const v = row[name];
        if (v == null) return '';
        let value = esc(v);
        if (schema['x-cms-asset']) value = await photo(v, row.alt ?? schema.title ?? name);
        else if (schema['x-cms-reference'] && typeof v === 'string') {
          const ref = await entry(v);
          value = esc(ref.data.title ?? ref.data.name ?? ref.id);
        } else if (schema['x-cms-richtext'] && Array.isArray(v))
          value = renderRichText(v as RichTextBlock[]);
        else if ((schema['x-cms-ui'] as { widget?: string } | undefined)?.widget === 'destination')
          value = await anchor({
            ...row,
            href: v,
            label: typeof v === 'string' ? v : (schema.title ?? name),
          });
        else if (!options.editing && schema.format === 'uri-reference' && siteHref(v))
          value = `<a href="${esc(v)}">${esc(v)}</a>`;
        return `<dt>${esc(schema.title ?? name)}</dt><dd>${value}</dd>`;
      }),
    );
    return `<section><h2>${esc(def.name)}</h2><dl>${fields.join('')}</dl></section>`;
  }
  async function children(list: unknown): Promise<string> {
    return (
      await Promise.all(
        rows(list).map(
          async r =>
            `<div data-site-block="${esc(r.kind)}" data-block-key="${esc(r._key)}">${await render(r)}</div>`,
        ),
      )
    ).join('');
  }
  async function render(row: RegisteredBlock): Promise<string> {
    const heading = row.heading ? `<h2>${esc(row.heading)}</h2>` : '';
    switch (row.kind) {
      case 'columns':
        return `<div data-columns="${esc(row.split)}" data-mobile="${esc(row.mobile)}"><div>${await children(row.left)}</div><div>${await children(row.right)}</div></div>`;
      case 'grid':
        return `${heading}<div data-grid="${esc(row.count)}">${await children(row.cards)}</div>`;
      case 'feature':
        return `<section data-tone="${esc(row.tone)}">${row.eyebrow ? `<small>${esc(row.eyebrow)}</small>` : ''}${heading}${row.body ? `<p>${esc(row.body)}</p>` : ''}</section>`;
      case 'testimonial':
        return `<blockquote>${esc(row.quote)}${row.author ? `<cite>${esc(row.author)}</cite>` : ''}</blockquote>`;
      case 'product-grid': {
        const products = await Promise.all(
          (Array.isArray(row.products) ? row.products : []).map(async id => {
            const item = await entry(id);
            return `<article><strong>${esc(item.data.title ?? item.data.name ?? item.id)}</strong><p>${esc(item.data.detail ?? item.data.description)}</p></article>`;
          }),
        );
        return `${heading}<div data-grid="${esc(row.count)}">${products.join('')}</div>`;
      }
      case 'shared': {
        const linked = await entry(String(row.reference));
        const value = linked.data.section;
        return value && typeof value === 'object' ? section(value as RegisteredBlock) : '';
      }
      case 'group':
        return `${row.text ? `<h2>${esc(row.text)}</h2>` : ''}${await children(row.children)}`;
      case 'heading':
        return `<h2>${esc(row.text)}</h2>`;
      case 'hero':
      case 'text':
      case 'image':
      case 'quote':
      case 'callout':
        if (row.text === undefined) return section(row);
        if (row.kind === 'image')
          return `<figure>${await photo(row.image, row.text)}<figcaption>${esc(row.text)}</figcaption></figure>`;
        if (row.kind === 'quote')
          return `<blockquote>${esc(row.text)}${row.attribution ? `<cite>${esc(row.attribution)}</cite>` : ''}</blockquote>`;
        return row.kind === 'callout'
          ? `<aside>${esc(row.text)}</aside>`
          : `<p>${esc(row.text)}</p>`;
      case 'navigation': {
        // Resolve in parallel, then mark only the first matching link in menu order.
        const menu = await Promise.all(
          rows(row.items).map(async item => ({
            item,
            links: await Promise.all(
              (item.kind === 'submenu' ? rows(item.links) : [item]).map(resolveLink),
            ),
          })),
        );
        const state = { currentUrl: options.currentUrl };
        const items = menu.map(({ item, links }) => {
          const html =
            item.kind === 'submenu'
              ? `<details><summary>${esc(item.label)}</summary><ul>${links.map(l => `<li>${link(l, state)}</li>`).join('')}</ul></details>`
              : link(links[0], state);
          return `<li data-child="${esc(item._key)}">${html}</li>`;
        });
        return `<nav data-slot="items" aria-label="${esc(row.label)}"><ul>${items.join('')}</ul></nav>`;
      }
      case 'faq':
        return `<section class="siteFAQ" data-slot="questions">${heading}${rows(row.questions)
          .map(
            q =>
              `<details data-child="${esc(q._key)}"><summary>${esc(q.question)}</summary><p>${esc(q.answer)}</p></details>`,
          )
          .join('')}</section>`;
      case 'cta':
        return `<section>${heading}${row.body ? `<p>${esc(row.body)}</p>` : ''}${await anchor(row)}</section>`;
      case 'form':
        return form(
          row,
          page,
          field,
          options.editing || content.isPreview || content.isAuthenticated
            ? false
            : (options.formAction ?? '/supacms/forms'),
        );
      case 'carousel': {
        const slides = await Promise.all(
          rows(row.slides).map(
            async slide =>
              `<figure data-child="${esc(slide._key)}">${await photo(slide.image, slide.alt)}${slide.caption ? `<figcaption>${esc(slide.caption)}</figcaption>` : ''}</figure>`,
          ),
        );
        return `<section aria-roledescription="carousel" aria-label="${esc(row.heading || 'Image gallery')}">${heading}
    <div data-controls hidden><button type="button" aria-label="Previous slide">←</button><span aria-live="polite"></span><button type="button" aria-label="Next slide">→</button></div>
    <div data-slides data-slot="slides">${slides.join('')}</div></section>`;
      }
      default:
        return options.renderCustom?.(row) ?? generic(row);
    }
  }
  const rendered = await Promise.all(
    rows(page.data[field]).map(async row => {
      const html = await render(row);
      return html
        ? `<div ${options.anchorPrefix ? `id="${esc(options.anchorPrefix)}${esc(row._key)}" ` : ''}data-site-block="${esc(row.kind)}" data-block-key="${esc(row._key)}">${html}</div>`
        : '';
    }),
  );
  const source = content.isPreview
    ? ` data-cms-entry="${esc(page.id)}" data-cms-field="${esc(fieldSource(page.id, field).field)}"`
    : '';
  return `<div data-supacms-blocks${source}>${rendered.join('')}</div>`;
}

/** Optional enhancement for server-rendered pages. Call the returned cleanup on unmount. */
export function enhanceSiteBlocks(root: ParentNode = document) {
  const controller = new AbortController();
  const { signal } = controller;
  for (const menu of root.querySelectorAll<HTMLDetailsElement>(
    '[data-supacms-blocks] nav details',
  )) {
    menu.addEventListener(
      'keydown',
      e => {
        if (e.key === 'Escape' && menu.open) {
          e.preventDefault();
          menu.open = false;
          menu.querySelector('summary')?.focus();
        }
      },
      { signal },
    );
    menu.addEventListener(
      'focusout',
      e => {
        if (!menu.contains(e.relatedTarget as Node | null)) menu.open = false;
      },
      { signal },
    );
  }
  for (const gallery of root.querySelectorAll<HTMLElement>(
    '[data-supacms-blocks] > [data-site-block="carousel"]',
  )) {
    const slides = gallery.querySelectorAll<HTMLElement>('[data-slides] > figure');
    const controls = gallery.querySelector<HTMLElement>('[data-controls]');
    if (!controls || slides.length < 2 || !controls.hidden) continue;
    let index = 0;
    function show(delta: number) {
      index = (index + delta + slides.length) % slides.length;
      slides.forEach((slide, i) => (slide.hidden = i !== index));
      controls!.querySelector('span')!.textContent = `${index + 1} / ${slides.length}`;
    }
    controls.hidden = false;
    show(0);
    controls
      .querySelectorAll('button')
      .forEach((button, i) => button.addEventListener('click', () => show(i ? 1 : -1), { signal }));
    signal.addEventListener('abort', () => {
      controls.hidden = true;
      slides.forEach(s => (s.hidden = false));
    });
  }
  for (const form of root.querySelectorAll<HTMLFormElement>(
    '[data-supacms-blocks] > [data-site-block="form"] > form',
  )) {
    if (form.hasAttribute('data-enhanced')) continue;
    form.setAttribute('data-enhanced', '');
    signal.addEventListener('abort', () => form.removeAttribute('data-enhanced'));
    if (new URL(form.action).origin !== location.origin) continue;
    let key = crypto.randomUUID();
    form.addEventListener('input', () => (key = crypto.randomUUID()), { signal });
    form.addEventListener(
      'submit',
      async e => {
        e.preventDefault();
        const submit = form.querySelector('button')!;
        const status = form.querySelector<HTMLElement>('[role=status]')!;
        if (submit.disabled) return;
        const body = new URLSearchParams();
        new FormData(form).forEach((v, k) => body.append(k, String(v)));
        body.set('key', key);
        const inputs = form.querySelectorAll<
          HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
        >('input,textarea,select');
        inputs.forEach(input => (input.disabled = true));
        submit.disabled = true;
        status.textContent = '';
        try {
          const response = await fetch(form.action, {
            method: 'POST',
            headers: { Accept: 'application/json' },
            body,
            signal,
          });
          const result = await response.json();
          if (response.ok) {
            form.reset();
            key = crypto.randomUUID();
          }
          status.textContent = response.ok ? result.message : result.error;
        } catch {
          if (!signal.aborted) status.textContent = 'Could not send. Please try again.';
        } finally {
          inputs.forEach(input => (input.disabled = false));
          submit.disabled = false;
        }
      },
      { signal },
    );
  }
  return () => controller.abort();
}

export async function mountSiteBlocks(
  root: Element,
  content: ContentClient,
  page: Page,
  field: string,
  options?: SiteBlockOptions,
) {
  root.innerHTML = await renderSiteBlocks(content, page, field, options);
  return enhanceSiteBlocks(root);
}
