import type { NodeView } from 'prosemirror-view';

import { create } from '../dom.ts';
import type { Picture } from './writer.ts';

/** Smaller than this, it could hardly be caught again. */
const MIN_WIDTH = 24;

/** A picture in the text, with a corner to drag while it is selected. */
export function pictureView(
  { alt, width, height }: Picture,
  source: string,
  resize: (width: number) => void,
): NodeView {
  const image = create('img');
  image.src = source;
  image.alt = alt;
  if (width !== undefined) image.width = width;
  if (height !== undefined) image.style.aspectRatio = `${width} / ${height}`;
  const corner = create('span', 'picture-corner');
  const dom = create('span', 'picture', image, corner);

  corner.addEventListener('pointerdown', (down) => {
    if (down.button !== 0) return;
    corner.setPointerCapture(down.pointerId);
    const oldWidth = image.getBoundingClientRect().width;
    const maxWidth = dom.closest('p, h1, h2, h3, h4, h5, h6')?.clientWidth ?? oldWidth;
    const drag = new AbortController();
    const widthAt = ({ clientX }: PointerEvent) =>
      Math.round(Math.max(MIN_WIDTH, Math.min(maxWidth, oldWidth + clientX - down.clientX)));
    const show = (move: PointerEvent) => (image.width = widthAt(move));
    const finish = (up: PointerEvent) => {
      drag.abort();
      if (up.clientX !== down.clientX) resize(widthAt(up));
    };
    const cancel = () => {
      drag.abort();
      if (width === undefined) image.removeAttribute('width');
      else image.width = width;
    };
    const { signal } = drag;
    corner.addEventListener('pointermove', show, { signal });
    corner.addEventListener('pointerup', finish, { signal });
    corner.addEventListener('pointercancel', cancel, { signal });
  });
  // The browser would drag the whole picture away, and the editor would select something else.
  corner.addEventListener('mousedown', (event) => event.preventDefault());
  return { dom, stopEvent: ({ target }) => target === corner };
}
