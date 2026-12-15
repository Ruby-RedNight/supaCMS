'use client';
import { useEffect, useRef } from 'react';
import { enhanceSiteBlocks } from '@supacms/client/blocks';
export function BlockExample({ html }: { html: string }) {
  const root = useRef<HTMLDivElement>(null);
  // Cloudflare’s HTMLRewriter Element overloads the browser DOM append method.
  useEffect(
    () => enhanceSiteBlocks(root.current! as unknown as ParentNode),
    [html],
  );
  return (
    <div
      className="block-example"
      ref={root}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}
