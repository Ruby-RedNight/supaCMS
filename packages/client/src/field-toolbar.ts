/** Move the preview host beside the selected field without wrapping the site's markup. */
export function anchorToolbar(panel: HTMLElement, field: HTMLElement) {
  const host = (panel.getRootNode() as ShadowRoot).host as HTMLElement;
  const viewport = window.visualViewport;
  const previous = host.style.cssText;
  const gap = 17,
    pad = 10;
  let frame = 0;
  const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));
  function position() {
    frame = 0;
    const x = viewport?.offsetLeft ?? 0,
      y = viewport?.offsetTop ?? 0;
    const right = x + (viewport?.width ?? window.innerWidth),
      bottom = y + (viewport?.height ?? window.innerHeight);
    host.style.maxWidth = Math.max(0, right - x - 2 * pad) + 'px';
    const box = field.getBoundingClientRect();
    const { width, height } = panel.getBoundingClientRect();
    const above = box.top - height - gap,
      below = box.bottom + gap;
    let left = box.left - 5,
      top = above;
    let side = 'above';
    if (box.width < 210 && box.right + gap + width < right - pad) {
      left = box.right + gap;
      top = box.top + (box.height - height) / 2;
      side = 'right';
    } else if (above < y + pad) {
      if (below + height <= bottom - pad) {
        top = below;
        side = 'below';
      } else if (box.right + gap + width <= right - pad) {
        left = box.right + gap;
        top = box.top;
        side = 'right';
      } else if (box.left - gap - width >= x + pad) {
        left = box.left - gap - width;
        top = box.top;
        side = 'left';
      } else {
        // A long paragraph can span the viewport. Leave the active line clear of the controls.
        const selection = window.getSelection();
        const caret =
          selection?.rangeCount && field.contains(selection.focusNode)
            ? selection.getRangeAt(0).getBoundingClientRect()
            : undefined;
        const keepTopClear =
          caret && caret.height ? caret.top < y + height + gap * 2 : box.top > y + (bottom - y) / 2;
        top = keepTopClear ? bottom - height - pad : y + pad;
        side = 'inside';
      }
    }
    top = clamp(top, y + pad, bottom - pad - height);
    left = clamp(left, x + pad, right - pad - width);
    host.style.left = Math.round(left) + 'px';
    host.style.top = Math.round(top) + 'px';
    const horizontal = side === 'left' || side === 'right';
    const arrow = horizontal
      ? clamp((box.top + box.bottom) / 2 - top, 15, height - 15)
      : clamp(box.left + Math.min(30, box.width / 2) - left, 18, width - 18);
    panel.style.setProperty('--arrow', arrow + 'px');
    panel.dataset.side = box.bottom < y || box.top > bottom ? 'inside' : side;
  }
  const request = () => {
    if (!frame) frame = requestAnimationFrame(position);
  };
  host.style.transform = 'none';
  host.style.bottom = 'auto';
  const resize = new ResizeObserver(request);
  resize.observe(field);
  resize.observe(panel);
  window.addEventListener('scroll', request, true);
  window.addEventListener('resize', request);
  viewport?.addEventListener('scroll', request);
  viewport?.addEventListener('resize', request);
  document.addEventListener('selectionchange', request);
  position();
  return () => {
    cancelAnimationFrame(frame);
    resize.disconnect();
    window.removeEventListener('scroll', request, true);
    window.removeEventListener('resize', request);
    viewport?.removeEventListener('scroll', request);
    viewport?.removeEventListener('resize', request);
    document.removeEventListener('selectionchange', request);
    host.style.cssText = previous;
    delete panel.dataset.side;
    panel.style.removeProperty('--arrow');
  };
}
