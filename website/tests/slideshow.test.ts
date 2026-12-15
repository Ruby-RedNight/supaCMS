import { test } from 'node:test';
import assert from 'node:assert/strict';
import { slideshowData, slideIndex } from '../lib/slideshow.ts';
type Deck = {
  title: string;
  description: string;
  slides: Array<{
    _key: string;
    title: string;
    theme: string;
    body: string | null;
  }>;
};
const deck: Deck = {
  title: 'A deck',
  description: 'Structured slides',
  slides: [
    { _key: 'one', title: 'One', body: 'Content', theme: 'forest' },
    { _key: 'two', title: 'Two', body: 'More content', theme: 'mint' },
  ],
};
void test('valid slideshow preserves authored order and stable keys', () =>
  assert.deepEqual(
    slideshowData(deck).slides.map((s) => s._key),
    ['one', 'two'],
  ));
for (const [name, change] of Object.entries({
  empty: (x: Deck): unknown => (x.slides = []),
  duplicate: (x: Deck): unknown => (x.slides[1]._key = 'one'),
  theme: (x: Deck): unknown => (x.slides[0].theme = 'unsafe'),
  title: (x: Deck): unknown => (x.slides[0].title = ''),
  body: (x: Deck): unknown => (x.slides[0].body = null),
  tooMany: (x: Deck): unknown =>
    (x.slides = Array.from({ length: 13 }, (_, i) => ({
      ...x.slides[0],
      _key: String(i),
    }))),
  longTitle: (x: Deck): unknown => (x.title = 'x'.repeat(121)),
  longBody: (x: Deck): unknown => (x.slides[0].body = 'x'.repeat(701)),
}))
  void test('rejects malformed slideshow: ' + name, () => {
    const x = structuredClone(deck);
    change(x);
    assert.throws(() => slideshowData(x));
  });
void test('navigation stays at first slide on previous', () =>
  assert.equal(slideIndex(0, -1, 4), 0));
void test('navigation stays at last slide on next', () =>
  assert.equal(slideIndex(3, 1, 4), 3));
void test('navigation moves between valid slides', () =>
  assert.equal(slideIndex(1, 1, 4), 2));
void test('single slide stays selected', () =>
  assert.equal(slideIndex(0, 1, 1), 0));
