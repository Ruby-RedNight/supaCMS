export type Slide = {
  _key: string;
  title: string;
  body: string;
  theme: 'forest' | 'mint' | 'ink';
};
export type Slideshow = { title: string; description: string; slides: Slide[] };
export function slideshowData(input: unknown): Slideshow {
  const d = input as Slideshow;
  if (
    !d ||
    typeof d.title !== 'string' ||
    !d.title ||
    d.title.length > 120 ||
    typeof d.description !== 'string' ||
    d.description.length > 400 ||
    !Array.isArray(d.slides) ||
    d.slides.length < 1 ||
    d.slides.length > 12
  )
    throw new Error('Invalid slideshow');
  const keys = new Set();
  for (const s of d.slides) {
    if (
      !s ||
      typeof s._key !== 'string' ||
      !s._key ||
      keys.has(s._key) ||
      typeof s.title !== 'string' ||
      !s.title ||
      s.title.length > 100 ||
      typeof s.body !== 'string' ||
      !s.body ||
      s.body.length > 700 ||
      !['forest', 'mint', 'ink'].includes(s.theme)
    )
      throw new Error('Invalid slide');
    keys.add(s._key);
  }
  return d;
}
export function slideIndex(current: number, delta: number, length: number) {
  return Math.max(0, Math.min(length - 1, current + delta));
}
