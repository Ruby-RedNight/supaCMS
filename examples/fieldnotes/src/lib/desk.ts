const el = (id: string) => document.getElementById(id)!;
const desk = el('desk');
const title = el('headline') as HTMLTextAreaElement;
const summary = el('summary') as HTMLTextAreaElement;
const form = el('edit') as HTMLFormElement;
const advance = el('advance') as HTMLButtonElement;
const preview = el('preview') as HTMLButtonElement;
const save = el('save') as HTMLButtonElement;
const message = el('message');
let revision = Number(desk.dataset.revision);
const live = Number(desk.dataset.live) || null;
let saved = { title: title.value, summary: summary.value };
let release: string | undefined;
let stage: 'editor' | 'review' | 'approved' | 'published' = 'editor';
let busy = false;

function render() {
  const dirty = title.value !== saved.title || summary.value !== saved.summary;
  const editing = stage === 'editor',
    done = stage === 'published';
  title.readOnly = summary.readOnly = busy || !editing;
  save.hidden = !editing;
  save.disabled = busy || !dirty;
  advance.hidden = done || (editing && (dirty || revision === live));
  advance.disabled = busy;
  advance.textContent = editing
    ? 'Send for review'
    : stage === 'review'
      ? 'Approve revision'
      : 'Publish cover';
  preview.disabled = busy || dirty;
  preview.hidden = done;
  preview.textContent = editing ? 'Preview draft ↗' : 'Preview release ↗';
  el('revise').hidden = editing || done;
  el('journal').hidden = !done;
  el('role').textContent = {
    editor: 'Editor',
    review: 'Reviewer',
    approved: 'Editor · Approved',
    published: 'Published',
  }[stage];
  el('revision').textContent = 'Revision ' + revision + (dirty ? ' · Unsaved' : '');
  message.textContent = busy
    ? 'Working…'
    : dirty
      ? 'Save your changes before opening the draft preview.'
      : editing
        ? live === revision
          ? 'Edit the headline or introduction. Your changes stay private until publication.'
          : 'Your draft is saved. Preview it before sending it for review.'
        : stage === 'review'
          ? 'Compare this revision with the published cover. Approve as the separate reviewer or return for edits.'
          : done
            ? 'The journal now shows this revision. No rebuild was needed.'
            : 'The reviewer approved this revision. Publish it to update the journal.';
}
async function action(action: string, fields: Record<string, unknown> = {}) {
  const r = await fetch('/api/workshop/action', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action,
      entry: 'fn-design',
      requestKey: crypto.randomUUID(),
      ...fields,
    }),
  });
  const body = await r.json();
  if (!r.ok)
    throw Error(
      r.status === 409
        ? 'The story changed. Copy any unsaved text and reload to compare the latest versions.'
        : body.error?.message || 'The request failed. Try again.',
    );
  return body.result;
}
async function run(task: () => Promise<void>) {
  if (busy) return;
  busy = true;
  render();
  try {
    await task();
    busy = false;
    render();
  } catch (error) {
    busy = false;
    render();
    message.textContent = (error as Error).message;
  }
}
form.addEventListener('input', render);
form.onsubmit = event => {
  event.preventDefault();
  if (save.disabled || save.hidden) return;
  void run(async () => {
    const updated = await action('save', {
      expected_revision: revision,
      data: { title: title.value, summary: summary.value },
    });
    revision = updated.revision;
    saved = {
      title: (title.value = updated.data.title),
      summary: (summary.value = updated.data.summary),
    };
  });
};
preview.onclick = () => {
  const tab = window.open('about:blank', '_blank');
  if (!tab) {
    message.textContent = 'Allow this page to open the preview in a new tab.';
    return;
  }
  tab.opener = null;
  void run(async () => {
    try {
      const result = await action('preview', { mode: 'snapshot', release });
      tab.location.replace(result.launch_url);
    } catch (error) {
      tab.close();
      throw error;
    }
  });
};
el('revise').onclick = () => {
  if (!busy) {
    stage = 'editor';
    release = undefined;
    render();
  }
};
advance.onclick = () =>
  void run(async () => {
    if (stage === 'editor') {
      release = (
        await action('submit-proof', { expected_revision: revision, published_revision: live })
      ).id;
      stage = 'review';
    } else if (stage === 'review') {
      await action('approve', { release });
      stage = 'approved';
    } else if (stage === 'approved') {
      await action('publish', { release });
      stage = 'published';
      el('live-label').textContent = 'Published edition · Revision ' + revision;
      el('live-title').textContent = saved.title;
      el('live-summary').textContent = saved.summary;
      // A preview opened in another tab shares the same HttpOnly cookie.
      const result = await fetch('/api/preview/exit', { method: 'POST', redirect: 'manual' });
      if (result.type !== 'opaqueredirect' && !result.ok)
        throw Error('Published. Exit preview in the preview tab before viewing the journal.');
    }
  });
render();
