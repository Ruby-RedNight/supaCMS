import { inlineEditor, type InlineEditing } from './inline-edit.js';
export type { InlineEditing, InlineRichSession, ComponentSession } from './inline-edit.js';
import { studioLink } from './studio.js';
export { studioLink, fieldSource, fieldAttributes, type FieldSource } from './studio.js';
/** Framework-independent browser surface. Import and mount only for an active preview. */
export type PreviewDockOptions = {
  inline?: InlineEditing;
  studioUrl?: string;
  endpoint?: string;
  context: {
    session: string;
    mode: string;
    entry: string;
    release?: string | null;
    expires_at: string;
  };
  entries?: string[];
  selectedVersion?: string;
  loadVersions?: () => Promise<{ value: string; label: string }[]>;
  selectVersion?: (value: string) => Promise<void>;
  refresh?: () => void | Promise<void>;
};
let activeDock: (() => void) | undefined;
export function mountPreviewDock(options: PreviewDockOptions) {
  if (typeof document === 'undefined') return () => {};
  const endpoint = options.endpoint ?? '/api/preview';
  if (!endpoint.startsWith('/') || endpoint.startsWith('//') || /[\\\u0000-\u0020]/.test(endpoint))
    throw new Error('Use a same-origin preview endpoint');
  activeDock?.();
  const host = document.createElement('div');
  host.id = 'supacms-preview-dock';
  const shadow = host.attachShadow({ mode: 'open' });
  document.body.append(host);
  shadow.innerHTML = `<style>:host{position:fixed;z-index:2147483000;bottom:max(20px,env(safe-area-inset-bottom));left:50%;transform:translateX(-50%);font:14px/1.4 system-ui,sans-serif;color:#f4f8f3;max-width:calc(100vw - 24px)}*{box-sizing:border-box}button{font:inherit;cursor:pointer;color:inherit;border:0;background:transparent;padding:10px 12px;border-radius:5px;white-space:nowrap}button:hover{background:#35473e}button:focus-visible{outline:2px solid #d8ef82;outline-offset:2px}.bar{display:flex;align-items:center;gap:3px;background:#172a22;border:1px solid #526359;border-radius:12px;padding:7px;box-shadow:0 10px 45px #0003}.brand{padding:0 12px;color:#d8ef82;white-space:nowrap;font-weight:650}.status{font-size:12px;opacity:.85;display:block;font-weight:400;max-width:220px;overflow:hidden;text-overflow:ellipsis}.divider{height:24px;width:1px;background:#536056;margin:0 5px}.details{background:#172a22;border:1px solid #526359;border-radius:10px;padding:20px;margin-bottom:8px;overflow-wrap:anywhere;max-width:620px}.details[hidden]{display:none}.details p{margin:7px 0;font-size:14px}.details a{color:#d8ef82}.badge{background:#d8ef82;color:#172a22;border-radius:3px;font-size:11px;padding:3px 6px;margin-right:8px}button[aria-pressed=true]{background:#365642}.source{font:12px/1.6 ui-monospace,monospace;color:#d8ef82}.end{color:#ffbfad}@media(max-width:640px){.brand{padding:0 6px;font-size:12px}.bar{flex-wrap:wrap;justify-content:center}.divider{display:none}button{font-size:12px;padding:9px}.status{max-width:150px}.details{max-width:calc(100vw - 24px)}}@media(prefers-reduced-motion:reduce){*{scroll-behavior:auto}}
 :host{width:max-content}
 .details.picked{padding:10px 14px}
 .picked .description,.picked .identity,.picked .expires,.editing .source,.editing>a,.editing+.bar{display:none}
 .picked .source{margin:0 0 6px}
 .editingTools:not([hidden]){display:flex;gap:4px;align-items:center;flex-wrap:wrap}
 .editingTools p{flex:1;min-width:105px;margin-right:14px}
 .editingTools button{margin-right:0!important}
 @media(max-width:640px){.details.picked{padding:8px}.editingTools p{font-size:12px;min-width:80px;margin:0}.bar{padding:4px}.details{max-height:42dvh;overflow-y:auto}}
 .modes,.more{display:flex;align-items:center;gap:2px}
 .modes{background:#0c1b15;border-radius:8px;padding:3px}
 .modes button[aria-pressed=true]{color:#153d35;background:#d8ef82;font-weight:600}
 .simple button{padding:9px 13px}
 .simple .brand{padding:0 10px}
 .simple .divider{display:none}
 .editing .more{display:none}
 .editingTools select{font:inherit;color:#fff;background:#263d31;border:1px solid #738d81;padding:9px;border-radius:6px;max-width:165px}
 .editingTools button:disabled{opacity:.55;cursor:default}
 .editingTools p{max-width:300px}
 @media(max-width:640px){.simple .brand{font-size:0}.simple .brand .status{font-size:12px;max-width:none}.simple .brand{width:100%;text-align:center;padding:5px}.simple{max-width:330px}.simple button,.editingTools button{min-height:40px}.editingTools select{max-width:125px}.editingTools p:has(+select:not([hidden])){flex-basis:100%}}
 .details.picked.editing{margin:0;position:relative;overflow:visible;max-height:none;box-shadow:0 5px 22px #102d2329,0 1px 4px #102d231a;padding:6px 8px}
 .editingTools{max-height:42dvh;overflow:auto}
 .editingTools p{font-size:13px;margin:0 5px}
 .editingTools button{padding:9px 12px}
 .editing[data-side]::before{content:'';position:absolute;width:12px;height:12px;transform:rotate(45deg);background:#172a22}
 .editing[data-side=above]::before{bottom:-6px;left:var(--arrow)}
 .editing[data-side=below]::before{top:-6px;left:var(--arrow)}
 .editing[data-side=right]::before{left:-6px;top:calc(var(--arrow) - 6px)}
 .editing[data-side=left]::before{right:-6px;top:calc(var(--arrow) - 6px)}
 .editing[data-side=inside]::before{display:none}
 </style><section class="details"  hidden><p class="description"></p><p class="identity"></p><p class="expires"></p><p class="source">Inspect a marked field to see its source.</p></section><div class="bar" role="region" aria-label="Supa CMS preview"><div class="brand">Supa Preview<span class="status" role="status" aria-live="polite"></span></div><span class="divider"></span><button data-action="refresh">Refresh</button><button data-action="pause" aria-pressed="false">Pause</button><button data-action="inspect" aria-pressed="false">Inspect</button><button data-action="details" aria-expanded="false">Details</button><button data-action="exit">Exit ↗</button></div>`;
  const $ = (s: string) => shadow.querySelector<HTMLElement>(s)!;
  const button = (a: string) => $(`[data-action=${a}]`) as HTMLButtonElement;
  let ended = false,
    disposed = false,
    checking = false,
    refreshing = false,
    inspecting = false,
    timer: ReturnType<typeof setTimeout> | undefined,
    version: string | undefined,
    failures = 0;
  const inline =
    options.inline && options.context.mode === 'live'
      ? inlineEditor(
          options.inline,
          options.context,
          $('.details'),
          $('.bar'),
          () => !disposed && !ended,
          () => {
            label('Draft saved');
            void refresh();
          },
          options.studioUrl,
        )
      : undefined;
  const key = 'supacms-preview-paused:' + options.context.session;
  let paused = sessionStorage.getItem(key) === 'true';
  const label = (text: string) => {
    $('.status').textContent = text;
  };
  let hints = true;
  const state = () =>
    label(
      options.context.mode === 'snapshot'
        ? 'Frozen snapshot'
        : paused
          ? 'Live · auto-refresh paused'
          : inline
            ? hints
              ? 'Select a field to edit'
              : 'Editing cues hidden'
            : 'Live · watching this page',
    );
  $('.description').textContent =
    options.context.mode === 'snapshot'
      ? 'This content is frozen. Later draft edits will not change it.'
      : 'This view follows the root draft and explicitly watched published references.';
  $('.identity').textContent =
    'Root: ' +
    options.context.entry +
    (options.context.release ? ' · Release: ' + options.context.release : '');
  $('.expires').textContent =
    'Expires ' + new Date(options.context.expires_at).toLocaleTimeString();
  if (options.loadVersions && options.selectVersion) {
    const picker = document.createElement('select');
    picker.setAttribute('aria-label', 'Preview version');
    picker.style.cssText =
      'font:inherit;max-width:210px;min-width:120px;color:#f4f8f3;background:#263d31;border:1px solid #526359;border-radius:5px;padding:9px';
    const placeholder = new Option('Choose a version…', '');
    placeholder.disabled = true;
    picker.add(placeholder);
    picker.disabled = true;
    $('.bar').insertBefore(picker, button('refresh'));
    void options
      .loadVersions()
      .then(items => {
        if (disposed) return;
        for (const item of items) picker.add(new Option(item.label, item.value));
        picker.value = options.selectedVersion ?? '';
        picker.disabled = false;
      })
      .catch(() => {
        placeholder.textContent = 'Versions unavailable';
      });
    picker.addEventListener('change', async () => {
      picker.disabled = true;
      clearTimeout(timer);
      label('Opening version…');
      try {
        await options.selectVersion!(picker.value);
      } catch {
        label('Could not open version · try again');
        picker.disabled = false;
        picker.value = options.selectedVersion ?? '';
        void check();
      }
    });
  }
  button('pause').hidden = options.context.mode === 'snapshot';
  button('pause').setAttribute('aria-pressed', String(paused));
  button('pause').textContent = paused ? 'Resume' : 'Pause';
  if (inline) {
    const modes = document.createElement('div');
    modes.className = 'modes';
    for (const action of ['edit', 'preview']) {
      const btn = document.createElement('button');
      btn.dataset.action = action;
      btn.textContent = action === 'edit' ? 'Edit' : 'Preview';
      btn.setAttribute('aria-pressed', String(action === 'edit'));
      modes.append(btn);
    }
    $('.bar').insertBefore(modes, button('details'));
    const more = document.createElement('div');
    more.className = 'more';
    more.append(button('refresh'), button('pause'), button('inspect'));
    $('.details').append(more);
    button('details').textContent = '•••';
    button('details').setAttribute('aria-label', 'Preview options');
    button('details').title = 'Preview options';
    $('.bar').classList.add('simple');
  }
  state();
  function end(message: string) {
    ended = true;
    if (!inline?.editing) inline?.toggle(false);
    clearTimeout(timer);
    label(message);
    $('.status').classList.add('end');
    button('refresh').disabled = true;
    button('pause').disabled = true;
  }
  async function api(path: string, body?: unknown) {
    const response = await fetch(endpoint + path, {
      credentials: 'same-origin',
      cache: 'no-store',
      ...(body === undefined
        ? {}
        : {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
          }),
    });
    if (!response.ok) {
      const error = Object.assign(new Error('Preview request failed'), {
        status: response.status,
        retry: Number(response.headers.get('Retry-After') ?? 0),
      });
      throw error;
    }
    return response.json();
  }
  async function refresh() {
    if (ended || refreshing || inline?.editing || disposed) return;
    refreshing = true;
    label('Updating…');
    try {
      await api('/context');
      if (disposed || inline?.editing) return;
      if (options.refresh) await options.refresh();
      else {
        sessionStorage.setItem('supacms-preview-scroll', String(scrollY));
        const url = new URL(location.href);
        url.searchParams.set('_preview', '1');
        location.replace(url);
      }
    } catch (e: any) {
      if (e.status === 401 || e.status === 403) end('Preview ended · exit to continue');
      else label('Unable to refresh · try again');
    } finally {
      refreshing = false;
    }
  }
  async function check() {
    if (disposed || ended || checking || document.hidden) return;
    clearTimeout(timer);
    checking = true;
    let delay = 2000;
    try {
      if (Date.now() >= Date.parse(options.context.expires_at)) {
        end('Preview expired · exit to continue');
        return;
      }
      if (options.context.mode === 'snapshot') {
        const context = await api('/context');
        if (context.session !== options.context.session) await refresh();
        delay = 15000;
      } else if (!paused) {
        if (version === undefined) {
          const context = await api('/context');
          if (context.session !== options.context.session) {
            await refresh();
            return;
          }
        }
        const result = await api('/version', {
          entries: options.entries?.length
            ? options.entries.slice(0, 100)
            : [options.context.entry],
        });
        if (version !== undefined && version !== result.version) {
          if (inline?.editing || document.activeElement?.matches('input,textarea,select'))
            label('Update available · finish typing or Refresh');
          else {
            await refresh();
            version = result.version;
          }
        } else {
          version = result.version;
          state();
        }
      }
      failures = 0;
    } catch (e: any) {
      if (e.status === 401 || e.status === 403) {
        end('Preview ended · exit to continue');
        return;
      }
      failures++;
      delay = Math.max(e.retry * 1000, Math.min(60000, 2000 * 2 ** Math.min(failures, 5)));
      label('Reconnecting…');
    } finally {
      checking = false;
      if (!disposed && !ended) timer = setTimeout(check, delay);
    }
  }
  const editLink = document.createElement('a');
  if (options.studioUrl && options.context.mode === 'live') {
    editLink.textContent = 'Edit in Studio';
    editLink.target = '_blank';
    editLink.rel = 'noopener noreferrer';
    editLink.hidden = true;
    $('.details').append(editLink);
  }
  const outlines = new Map<HTMLElement, string>();
  function inspect(enabled: boolean) {
    inspecting = enabled;
    button('inspect').setAttribute('aria-pressed', String(enabled));
    if (enabled) {
      document.querySelectorAll<HTMLElement>('[data-cms-entry][data-cms-field]').forEach(el => {
        outlines.set(el, el.style.outline);
        el.style.outline = '2px dashed #41a57c';
      });
      label('Inspect · select a marked field');
    } else {
      outlines.forEach((v, e) => (e.style.outline = v));
      outlines.clear();
      $('.details').hidden = true;
      button('details').setAttribute('aria-expanded', 'false');
      state();
    }
  }
  const clicked = (event: MouseEvent) => {
    if (!inspecting && inline?.click(event)) return;
    if (!inspecting || inline?.editing) return;
    const el = (event.target as Element)?.closest<HTMLElement>('[data-cms-entry][data-cms-field]');
    if (!el) return;
    event.preventDefault();
    event.stopPropagation();

    $('.details').classList.add('picked');
    $('.details').hidden = false;
    button('details').setAttribute('aria-expanded', 'true');
    const detail = { entry: el.dataset.cmsEntry, field: el.dataset.cmsField };
    $('.source').textContent = detail.entry + ' → ' + detail.field;
    if (options.studioUrl && options.context.mode === 'live' && detail.entry && detail.field) {
      editLink.href = studioLink(options.studioUrl, { entry: detail.entry, field: detail.field });
      editLink.hidden = false;
    }
    host.dispatchEvent(new CustomEvent('supacms:inspect', { detail, bubbles: true }));
  };
  const visible = () => {
    clearTimeout(timer);
    if (!document.hidden) void check();
  };
  const actions = (event: Event) => {
    const action = (event.target as Element).closest<HTMLElement>('[data-action]')?.dataset.action;
    if (action === 'refresh') void refresh();
    if (action === 'pause') {
      paused = !paused;
      sessionStorage.setItem(key, String(paused));
      button('pause').setAttribute('aria-pressed', String(paused));
      button('pause').textContent = paused ? 'Resume' : 'Pause';
      state();
      if (!paused) void check();
    }
    if (action === 'edit' || action === 'preview') {
      hints = action === 'edit';
      if (inspecting) inspect(false);
      inline?.toggle(hints);
      button('edit').setAttribute('aria-pressed', String(hints));
      button('preview').setAttribute('aria-pressed', String(!hints));
      $('.details').hidden = true;
      button('details').setAttribute('aria-expanded', 'false');
      if (!ended) state();
    }
    if (action === 'inspect') {
      if (!inspecting) inline?.toggle(false);
      inspect(!inspecting);
      if (!inspecting) inline?.toggle(hints);
    }
    if (action === 'details') {
      const panel = $('.details');
      panel.hidden = panel.classList.contains('picked') ? false : !panel.hidden;
      panel.classList.remove('picked');
      button('details').setAttribute('aria-expanded', String(!$('.details').hidden));
    }
    if (action === 'exit') {
      const form = document.createElement('form');
      form.method = 'POST';
      form.action = endpoint + '/exit';
      document.body.append(form);
      form.submit();
    }
  };
  shadow.addEventListener('click', actions);
  document.addEventListener('click', clicked, true);
  document.addEventListener('visibilitychange', visible);
  const scroll = sessionStorage.getItem('supacms-preview-scroll');
  if (scroll) {
    sessionStorage.removeItem('supacms-preview-scroll');
    requestAnimationFrame(() => window.scrollTo(0, Number(scroll)));
  }
  void check();
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    if (activeDock === dispose) activeDock = undefined;
    window.removeEventListener('pagehide', dispose);
    clearTimeout(timer);
    inline?.dispose();
    inspect(false);
    document.removeEventListener('click', clicked, true);
    document.removeEventListener('visibilitychange', visible);
    shadow.removeEventListener('click', actions);
    host.remove();
  };
  activeDock = dispose;
  window.addEventListener('pagehide', dispose, { once: true });
  return dispose;
}
