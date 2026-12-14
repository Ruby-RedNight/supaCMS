import { Suspense, useId, useState } from 'react';
import type { SupaCMS } from '@supacms/client';
import { RichEditor, formatted } from './fields';
import './inline-writer.css';

type Props = {
  fieldId?: string;
  focus?: () => void;
  client: SupaCMS;
  value: string;
  change: (value: string) => void;
};

// Resolve the click before replacing the rendered paragraphs with ProseMirror.
// Each paragraph adds one opening and closing token to document positions.
export function inlinePosition(event?: MouseEvent) {
  if (!event || !(event.target instanceof Element)) return 1;
  const paragraph = event.target.closest('.paragraph');
  if (!paragraph) return 1;
  let pos = 1;
  for (let el = paragraph.previousElementSibling; el; el = el.previousElementSibling) {
    pos += 2 + (el.querySelector('[data-copy]')?.textContent?.length || 0);
  }
  const copy = paragraph.querySelector('[data-copy]');
  const point = document.caretPositionFromPoint?.(event.clientX, event.clientY);
  const range = point ? null : document.caretRangeFromPoint?.(event.clientX, event.clientY);
  const node = point?.offsetNode ?? range?.startContainer;
  if (copy && node && copy.contains(node)) {
    const prefix = document.createRange();
    prefix.selectNodeContents(copy);
    prefix.setEnd(node, point?.offset ?? range!.startOffset);
    pos += prefix.toString().length;
  }
  return pos;
}

export function ActiveWriter({
  fieldId,
  client,
  value,
  change,
  position,
  close,
  focus,
}: Props & { position: number; close: () => void }) {
  const id = useId();
  return (
    <div className="inlineWriting">
      <Suspense fallback={<p role="status">Opening editor…</p>}>
        <RichEditor
          id={fieldId ?? id}
          client={client}
          disabled={false}
          focus={focus ?? (() => {})}
          value={value}
          change={change}
          inline={{ position, close }}
        />
      </Suspense>
    </div>
  );
}
export function InlineWriter(p: Props) {
  const [position, start] = useState<number>();
  return position === undefined ? (
    <button
      type="button"
      className="mark inlineCopy"
      aria-label="Edit formatted text"
      onClick={e => start(inlinePosition(e.nativeEvent))}
    >
      {formatted(JSON.parse(p.value || '[]'))}
    </button>
  ) : (
    <>
      <ActiveWriter {...p} position={position} close={() => start(undefined)} />
      <button className="inlineDone" type="button" onClick={() => start(undefined)}>
        Done editing
      </button>
    </>
  );
}
