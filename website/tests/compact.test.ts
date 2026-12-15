import { test } from 'node:test';
import assert from 'node:assert/strict';
import { edition, deck } from '../lib/edition.ts';
import { compactMarkdown } from '../lib/compact.ts';

void test('compact reading view preserves each record, prose, links and revision', () => {
  const md = compactMarkdown(edition);
  assert.ok(Buffer.byteLength(md) < Buffer.byteLength(JSON.stringify(edition)));
  for (const r of edition.records) {
    assert.ok(
      md.includes(r.entry_id + ' · ' + r.model_id + ' · rev ' + r.revision),
    );
    if ('body' in r.data && r.data.body)
      for (const b of r.data.body.blocks) {
        if (b.text) assert.ok(md.includes(b.text));
        for (const step of b.steps ?? []) assert.ok(md.includes(step));
      }
  }
  assert.ok(
    md.includes(
      '[Content without the chrome](/content/content-without-the-chrome.md)',
    ),
  );
  assert.ok(!md.includes('undefined'));
});
void test('slide text survives compact rendering in order', () => {
  const text = compactMarkdown(deck);
  let previous = -1;
  for (const s of deck.data.slides) {
    assert.ok(text.indexOf(s.body) > previous);
    previous = text.indexOf(s.body);
  }
});
