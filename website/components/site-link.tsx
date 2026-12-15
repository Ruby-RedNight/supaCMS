import type { ComponentProps } from 'react';

/** Use native navigation: the deployed Vinext RSC link handler can fail before
 * navigation. Real anchors preserve keyboard, modifier-click, and URL behavior. */
export default function SiteLink(props: ComponentProps<'a'>) {
  return <a {...props}>{props.children}</a>;
}
