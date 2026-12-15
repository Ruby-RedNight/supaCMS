import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  startProof,
  ready,
  proofReducer as change,
} from '../lib/fieldnotes-proof.ts';
const published = Object.freeze({
  title: 'Original',
  summary: 'Published copy',
  revision: 2,
});

void test('draft and approval never change what readers see until the exact revision is published', () => {
  const original = startProof(published);
  const edit = change(original, {
    type: 'edit',
    field: 'title',
    value: 'New cover',
  });
  assert.ok(ready(edit));
  const review = change(edit, { type: 'save' });
  assert.equal(review.working.revision, 3);
  const approved = change(review, { type: 'approve' });
  for (const proof of [original, edit, review, approved])
    assert.equal(proof.published, published);
  for (const proof of [original, edit, review])
    assert.equal(change(proof, { type: 'publish' }), proof);
  assert.equal(
    change(approved, { type: 'edit', field: 'summary', value: 'unapproved' }),
    approved,
  );
  const done = change(approved, { type: 'publish' });
  assert.equal(done.published, review.working);
  assert.equal(done.published.title, 'New cover');
  assert.equal(change(done, { type: 'publish' }), done);
  assert.deepEqual(startProof(published), original);
});
void test('revising an approval requires a new review and a fresh revision', () => {
  const draft = change(startProof(published), {
    type: 'edit',
    field: 'summary',
    value: 'Changed',
  });
  const approved = change(change(draft, { type: 'save' }), { type: 'approve' });
  const revise = change(approved, { type: 'revise' });
  assert.equal(change(revise, { type: 'publish' }), revise);
  const second = change(revise, { type: 'save' });
  assert.equal(second.working.revision, 4);
  assert.equal(second.stage, 'review');
  assert.equal(second.published, published);
});
void test('proof accepts only bounded, nonblank changes and treats markup as text', () => {
  const original = startProof(published);
  assert.equal(change(original, { type: 'save' }), original);
  for (const field of ['title', 'summary'] as const) {
    for (const value of ['  ', ' ' + published[field] + ' '])
      assert.equal(
        ready(change(original, { type: 'edit', field, value })),
        false,
      );
    const edited = change(original, {
      type: 'edit',
      field,
      value: '<strong>text</strong>' + 'a'.repeat(800),
    });
    assert.equal(edited.working[field].length, field === 'title' ? 120 : 500);
    assert.ok(edited.working[field].startsWith('<strong>text</strong>'));
  }
});
void test('interactive cover contains no write client, storage, markup injection or network hooks', () => {
  for (const path of [
    '../components/fieldnotes-proof.tsx',
    '../lib/fieldnotes-proof.ts',
  ]) {
    const source = readFileSync(new URL(path, import.meta.url), 'utf8');
    assert.doesNotMatch(
      source,
      /\b(fetch|XMLHttpRequest|sendBeacon|localStorage|sessionStorage|indexedDB|dangerouslySetInnerHTML|document|window|process)\b|@supabase\/|@supacms\//,
    );
  }
});
