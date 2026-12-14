import type { SupaCMS } from '@supacms/client';
import { ImageAsset } from './media';
import { text } from './types';
import './block-preview.css';

export function BlockPreview({ rows, client }: { rows: unknown[]; client: SupaCMS }) {
  return rows.map((row, index) => {
    if (!row || typeof row !== 'object') return null;
    const b = row as Record<string, unknown>;
    const kind = ['heading', 'quote', 'image', 'callout', 'group'].includes(String(b.kind))
      ? String(b.kind)
      : 'text';
    return (
      <span
        data-block-key={text(b._key)}
        key={text(b._key) || index}
        className={'contentBlock ' + kind}
      >
        {kind === 'image' && typeof b.image === 'string' && (
          <ImageAsset client={client} id={b.image} />
        )}
        {kind === 'group' && Array.isArray(b.children) ? (
          <>
            <strong>{text(b.text)}</strong>
            <BlockPreview client={client} rows={b.children} />
          </>
        ) : (
          text(b.text)
        )}
        {kind === 'quote' && !!b.attribution && <cite>— {text(b.attribution)}</cite>}
      </span>
    );
  });
}
