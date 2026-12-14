import { anchorToolbar } from './field-toolbar.js';
import { studioLink, type FieldSource } from './studio.js';

type Patch = { field: string; value: string };
/** Site-owned rich editor. Values use serialized Portable Text, never rendered HTML.
 * Render the read-only version when session is absent (blur, cancel or save).
 */
export type InlineRichSession = {
  change: (value: string) => void;
  cancel: () => void;
  event?: MouseEvent;
};
export type ComponentSession = {
  target: Element;
  revision: number;
  active: () => boolean;
  close: (savedRevision?: number) => void;
};
export type InlineEditing = {
  /** Own an on-page component editor. Keep its root mounted until close(). */
  components?: Record<string, (session: ComponentSession) => void>;

  /** Revision of the root entry used to render the page. */
  revision: number;
  /** JSON pointers to untransformed plain text rendered as leaf elements. */
  fields: readonly string[];
  /** Explicitly opt in rich fields. Decode their JSON in the save handler. */
  richText?: Record<
    string,
    { value: string; render: (value: string, session?: InlineRichSession) => void }
  >;
  /** Optional display titles for field hints. */
  labels?: Record<string, string>;
  /** Non-text fields that should open the corresponding Studio control. */
  studioFields?: readonly string[];
  /** Render a choice locally. Cancel restores the initial value through the same callback. */
  choices?: Record<
    string,
    { value: string; options: readonly string[]; preview: (value: string) => void }
  >;
  save: (
    change: FieldSource & { value: string; expected_revision: number },
  ) => Promise<{ revision: number }>;
  /** When supplied, editors can change multiple fields before saving one draft. */
  saveBatch?: (change: {
    entry: string;
    expected_revision: number;
    changes: Patch[];
  }) => Promise<{ revision: number }>;
};

const marker = 'data-supacms-edit';
const selector = '[data-cms-entry][data-cms-field]';
const css = `
[${marker}]{
 outline:1px solid rgba(19,121,92,.24)!important;
 outline-offset:5px;cursor:text;scroll-margin-block:80px 145px;
}
[${marker}="choice"],[${marker}="studio"]{cursor:pointer}
[${marker}][data-supacms-active],[${marker}]:hover,[${marker}]:focus-visible,[${marker}][contenteditable]{
 outline:2px solid #168564!important;
 background-color:rgba(25,160,115,.045)
}
[${marker}]:not([data-supacms-active])::after{
 content:"";position:absolute;right:-15px;top:-14px;width:19px;height:19px;
 pointer-events:auto;cursor:pointer;border:1px solid #b8d9ce;border-radius:50%;z-index:1;
 background:#f1faf6 url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 24 24' fill='none' stroke='%23097157' stroke-width='2' stroke-linejoin='round'%3E%3Cpath d='m15 5 4 4M4 20l1-5L17 3q1-1 2 0l2 2q1 1 0 2L9 19z'/%3E%3C/svg%3E") center no-repeat
}
[${marker}]:hover::after,[${marker}]:focus-visible::after{border-color:#168564;background-color:#d7f8e9}
[${marker}]:empty{display:block;min-height:1.2em;min-width:2em}
[${marker}]:empty:not([contenteditable])::before{content:attr(title);opacity:.6;font:14px system-ui}
`;

function placeCaret(el: HTMLElement, event?: MouseEvent) {
  const selection = window.getSelection();
  if (!selection) return;
  if (event) {
    const doc = document as Document & {
      caretPositionFromPoint?: (
        x: number,
        y: number,
      ) => { offsetNode: Node; offset: number } | null;
    };
    const point = doc.caretPositionFromPoint?.(event.clientX, event.clientY);
    const range = point ? null : document.caretRangeFromPoint?.(event.clientX, event.clientY);
    const node = point?.offsetNode ?? range?.startContainer;
    if (node && el.contains(node)) {
      selection.collapse(node, point?.offset ?? range!.startOffset);
      return;
    }
  }
  selection.selectAllChildren(el);
  selection.collapseToEnd();
}

export function inlineEditor(
  config: InlineEditing,
  context: { entry: string; expires_at: string },
  panel: HTMLElement,
  bar: HTMLElement,
  active: () => boolean,
  saved: () => void,
  studioUrl?: string,
) {
  const style = document.createElement('style');
  style.textContent = css;
  document.head.append(style);
  const tools = document.createElement('div');
  tools.className = 'editingTools';
  tools.setAttribute('role', 'group');
  tools.setAttribute('aria-label', 'Field controls');
  const save = document.createElement('button'),
    cancel = document.createElement('button'),
    message = document.createElement('p'),
    select = document.createElement('select');
  save.textContent = 'Save draft';
  save.style.cssText = 'background:#d8ef82;color:#172a22';
  cancel.textContent = 'Cancel';
  message.setAttribute('role', 'status');
  tools.append(message, select, save, cancel);
  tools.hidden = true;
  panel.append(tools);
  const marked = new Map<HTMLElement, () => void>();
  const drafts = new Map<string, { original: string; value: string; el: HTMLElement }>();
  let current: HTMLElement | undefined,
    busy = false,
    enabled = true,
    revision = config.revision;
  const valid = () =>
    active() &&
    Date.now() < Date.parse(context.expires_at) &&
    Number.isSafeInteger(revision) &&
    revision > 0;
  const rich = (field: string) =>
    config.richText && Object.hasOwn(config.richText, field) ? config.richText[field] : undefined;
  let component: HTMLElement | undefined;
  const custom = (field: string) =>
    config.components && Object.hasOwn(config.components, field)
      ? config.components[field]
      : undefined;
  const choice = (field: string) =>
    config.choices && Object.hasOwn(config.choices, field) ? config.choices[field] : undefined;
  function name(field: string) {
    const key = field.split('/').pop()!.replace(/[-_]/g, ' ');
    return config.labels?.[field] || key.charAt(0).toUpperCase() + key.slice(1);
  }
  function mark() {
    if (!enabled || !valid()) return;
    document.querySelectorAll<HTMLElement>(selector).forEach(el => {
      const field = el.dataset.cmsField;
      if (
        marked.has(el) ||
        el.dataset.cmsEntry !== context.entry ||
        !field ||
        el.closest('a,button,label,[contenteditable]')
      )
        return;
      const picker = choice(field);
      const studio = studioUrl && config.studioFields?.includes(field);
      if (
        !studio &&
        !custom(field) &&
        !rich(field) &&
        !picker &&
        (!config.fields.includes(field) ||
          el.childElementCount ||
          !el.matches('h1,h2,h3,h4,h5,h6,p,span,div,blockquote,li,figcaption,small,strong,em'))
      )
        return;
      const attrs = ['tabindex', 'aria-description', 'title', marker].map(
        k => [k, el.getAttribute(k)] as const,
      );
      const position = el.style.position,
        space = el.style.whiteSpace;
      if (getComputedStyle(el).position === 'static') el.style.position = 'relative';
      const label = studio
        ? 'Edit ' + name(field) + ' in Studio'
        : (picker ? 'Change ' : 'Edit ') + name(field);
      el.setAttribute(
        marker,
        custom(field)
          ? 'component'
          : studio
            ? 'studio'
            : picker
              ? 'choice'
              : rich(field)
                ? 'rich'
                : 'text',
      );
      el.tabIndex = 0;
      el.title = label;
      el.setAttribute('aria-description', label + ' with Enter');
      marked.set(el, () => {
        for (const [k, v] of attrs)
          if (v === null) el.removeAttribute(k);
          else el.setAttribute(k, v);
        el.style.position = position;
        el.style.whiteSpace = space;
      });
    });
  }
  function clear() {
    marked.forEach(undo => undo());
    marked.clear();
  }
  const changes = () =>
    Array.from(drafts, ([field, d]) => ({ field, value: d.value })).filter(
      p => drafts.get(p.field)!.original !== p.value,
    );
  function status() {
    const count = changes().length;
    save.disabled = !count || busy;
    message.textContent =
      count > 1
        ? count + ' changes'
        : count
          ? 'Unsaved changes'
          : 'Editing ' + name(current!.dataset.cmsField!);
  }
  function input() {
    if (!current || busy) return;
    const field = current.dataset.cmsField!;
    const picker = choice(field);
    const value = picker ? select.value : current.innerText;
    drafts.get(field)!.value = value;
    picker?.preview(value);
    status();
  }
  let releaseAnchor: (() => void) | undefined;
  function blur() {
    releaseAnchor?.();
    releaseAnchor = undefined;
    if (!current) return;
    const field = current.dataset.cmsField!;
    current.removeEventListener('input', input);
    const adapter = rich(field);
    if (adapter) {
      current.inert = false;
      adapter.render(drafts.get(field)!.value);
    } else if (!choice(field)) {
      current.removeAttribute('contenteditable');
      current.textContent = drafts.get(field)!.value;
    }
    current.removeAttribute('data-supacms-active');
    current = undefined;
  }
  function guard(event: BeforeUnloadEvent) {
    if (busy || changes().length) {
      event.preventDefault();
      event.returnValue = true;
    }
  }
  function finish(accepted = false) {
    const target = current;
    blur();
    for (const [field, d] of drafts) {
      const picker = choice(field);
      const adapter = rich(field);
      if (adapter) {
        if (accepted) adapter.value = d.value;
        else adapter.render(d.original);
      } else if (picker) {
        if (accepted) picker.value = d.value;
        else picker.preview(d.original);
      } else {
        if (!accepted) d.el.textContent = d.original;
        d.el.style.whiteSpace = originalSpace.get(d.el) ?? '';
      }
    }
    drafts.clear();
    tools.hidden = panel.hidden = true;
    bar.inert = false;
    panel.classList.remove('editing', 'picked');
    window.removeEventListener('beforeunload', guard);
    if (!accepted && target?.isConnected) target.focus({ preventScroll: true });
  }
  const originalSpace = new WeakMap<HTMLElement, string>();
  function begin(el: HTMLElement, event?: MouseEvent) {
    if (!valid() || !marked.has(el) || busy || current === el) return;
    const field = el.dataset.cmsField!;
    if (!field) return;
    const open = custom(field);
    if (open) {
      if (changes().length) {
        message.textContent = 'Save or cancel before editing a section';
        return;
      }
      if (current) finish();
      component = el;
      el.setAttribute('data-supacms-active', '');
      bar.style.display = 'none';
      const close = (savedRevision?: number) => {
        if (component !== el) return;
        component = undefined;
        el.removeAttribute('data-supacms-active');
        bar.style.display = '';
        if (savedRevision !== undefined && savedRevision > revision) {
          revision = savedRevision;
          saved();
        }
      };
      try {
        open({
          target: event?.target instanceof Element ? event.target : el,
          revision,
          active: () => component === el && valid(),
          close,
        });
      } catch (e) {
        close();
        throw e;
      }
      return;
    }
    if (studioUrl && el.getAttribute(marker) === 'studio') {
      window.open(
        studioLink(studioUrl, { entry: context.entry, field }),
        '_blank',
        'noopener,noreferrer',
      );
      return;
    }
    if (!config.saveBatch && changes().some(c => c.field !== field)) {
      message.textContent = 'Save or cancel before switching fields';
      return;
    }
    blur();
    const picker = choice(field);
    const adapter = rich(field);
    const original = adapter?.value ?? picker?.value ?? el.textContent ?? '';
    if (!drafts.has(field)) {
      drafts.set(field, { original, value: original, el });
      originalSpace.set(el, el.style.whiteSpace);
    }
    current = el;
    el.setAttribute('data-supacms-active', '');
    tools.hidden = panel.hidden = false;
    bar.inert = true;
    panel.classList.add('picked', 'editing');
    window.addEventListener('beforeunload', guard);
    select.hidden = !picker;
    if (adapter) {
      const draft = drafts.get(field)!;
      adapter.render(draft.value, {
        event,
        cancel: () => {
          if (current === el && !busy) finish();
        },
        change(value) {
          if (current !== el || busy || drafts.get(field) !== draft) return;
          draft.value = value;
          status();
        },
      });
    } else if (picker) {
      select.replaceChildren(...picker.options.map(v => new Option(v, v)));
      select.setAttribute('aria-label', name(field));
      select.value = drafts.get(field)!.value;
      select.focus({ preventScroll: true });
    } else {
      el.setAttribute('contenteditable', 'plaintext-only');
      if (!el.isContentEditable) {
        finish();
        return;
      }
      el.style.whiteSpace = 'pre-wrap';
      el.addEventListener('input', input);
      el.focus({ preventScroll: true });
      placeCaret(el, event);
    }

    const box = el.getBoundingClientRect();
    if (box.bottom > window.innerHeight && box.height < window.innerHeight - 145)
      el.scrollIntoView({ block: 'center' });
    status();
    releaseAnchor = anchorToolbar(panel, el);
  }
  select.onchange = input;
  cancel.onclick = () => {
    if (!busy) finish();
  };
  save.onclick = async () => {
    if (busy || !current) return;
    if (!valid()) {
      message.textContent = 'Preview ended. Copy your edits before leaving.';
      return;
    }
    const updates = changes();
    if (!updates.length) return;
    busy = save.disabled = cancel.disabled = select.disabled = true;
    if (!select.hidden) select.blur();
    else if (rich(current.dataset.cmsField!)) current.inert = true;
    else current.setAttribute('contenteditable', 'false');
    message.textContent = 'Saving draft…';
    try {
      const base = { entry: context.entry, expected_revision: revision };
      const result = config.saveBatch
        ? await config.saveBatch({ ...base, changes: updates })
        : await config.save({ ...base, ...updates[0] });
      if (!active()) return;
      if (!Number.isSafeInteger(result.revision) || result.revision <= revision)
        throw Error('Reload to check the saved revision.');
      revision = result.revision;
      finish(true);
      saved();
    } catch (error) {
      if (!active()) return;
      message.textContent =
        error instanceof Error ? error.message : 'Could not save. Your edits are still here.';
      if (current && rich(current.dataset.cmsField!)) current.inert = false;
      else if (current && select.hidden) {
        current.setAttribute('contenteditable', 'plaintext-only');
        current.focus();
      }
    } finally {
      busy = save.disabled = cancel.disabled = select.disabled = false;
    }
  };
  function key(e: KeyboardEvent) {
    if (component || !enabled || e.isComposing || e.defaultPrevented) return;
    if (current && e.key === 'Tab' && !e.shiftKey && e.target === current) {
      e.preventDefault();
      if (save.disabled) cancel.focus();
      else save.focus();
      return;
    }
    if (current && e.key === 'Escape') {
      e.preventDefault();
      cancel.click();
      return;
    }
    if (current && (e.ctrlKey || e.metaKey) && (e.key === 'Enter' || e.key.toLowerCase() === 's')) {
      e.preventDefault();
      save.click();
      return;
    }
    const el = e.target as HTMLElement;
    if (marked.has(el) && current !== el && ['Enter', ' '].includes(e.key)) {
      e.preventDefault();
      begin(el);
    }
  }
  document.addEventListener('keydown', key);
  mark();
  return {
    click(event: MouseEvent) {
      if (component) return true;
      if (!enabled || !valid()) return false;
      const el = (event.target as Element)?.closest<HTMLElement>(selector);
      if (!el || !marked.has(el)) {
        if (
          current &&
          !busy &&
          !changes().length &&
          event.target !== (panel.getRootNode() as ShadowRoot).host
        )
          finish();
        return false;
      }
      if (current !== el) {
        event.preventDefault();
        event.stopPropagation();
        begin(el, event);
      }
      return true;
    },
    toggle(on: boolean) {
      enabled = on;
      if (on) mark();
      else clear();
    },
    get editing() {
      return !!current || !!component;
    },
    dispose() {
      component?.removeAttribute('data-supacms-active');
      component = undefined;
      bar.style.display = '';
      if (current) finish();
      clear();
      document.removeEventListener('keydown', key);
      style.remove();
      tools.remove();
    },
  };
}
