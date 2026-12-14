import { useEffect, useRef, useState } from 'react';
import type { SupaCMS } from '@supacms/client';
import { renderSiteBlocks, enhanceSiteBlocks } from '@supacms/client/blocks';
import '@supacms/client/blocks.css';
import { type Data, type Schema, errorText } from './types';
import './site-library.css';

export type PublishedPage = { id: string; revision: number; model?: string; field?: string };
type Props = { client: SupaCMS; page?: PublishedPage; schema?: Schema };
export function SDKBlocks({ client, value, page, schema }: Props & { value: unknown }) {
  const root = useRef<HTMLDivElement>(null);
  const [error, fail] = useState('');
  const { id, revision, model, field = 'composition' } = page ?? {};
  const serialized = JSON.stringify(value ?? []);
  useEffect(() => {
    const target = root.current!;
    let active = true,
      cleanup: (() => void) | undefined;
    fail('');
    renderSiteBlocks(
      client.content(),
      { id: id ?? 'preview', revision: revision ?? 0, data: { [field]: JSON.parse(serialized) } },
      field,
      {
        schema,
        anchorPrefix: id && field === 'composition' ? 'block-' : undefined,
        formAction:
          model && model !== 'articles'
            ? '/supacms/forms?model=' + encodeURIComponent(model)
            : undefined,
        editing: !id,
        currentUrl: location.href,
        assetUrl: id
          ? undefined
          : async asset =>
              (await client.raw('get', '/v1/assets/{id}/url', { path: { id: asset } })).url,
      },
    )
      .then(html => {
        if (!active) return;
        target.innerHTML = html;
        cleanup = enhanceSiteBlocks(target);
      })
      .catch(e => {
        if (active) fail(errorText(e));
      });
    return () => {
      active = false;
      cleanup?.();
      target.replaceChildren();
    };
  }, [client, id, revision, model, field, schema, serialized]);
  return (
    <>
      {error && <p role="alert">{error}</p>}
      <div ref={root} />
    </>
  );
}
export function LibraryBlock({ row, ...props }: Props & { row: Data }) {
  return <SDKBlocks {...props} value={[row]} />;
}
