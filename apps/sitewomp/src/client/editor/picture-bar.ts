import { button, create } from '../dom.ts';
import { resized, writeSize } from './picture-size.ts';
import type { Picture } from './writer.ts';

interface PictureBarOptions {
  onChange: (picture: Picture) => void;
  /** Undefined where the site does not say where its pictures are. */
  choose: (() => Promise<string | undefined>) | undefined;
  /** The person is done here. */
  onLeave: () => void;
}

/** One line below the toolbar, for the picture that is selected. */
export function pictureBar({ onChange, choose, onLeave }: PictureBarOptions) {
  let shown: Picture | undefined;
  const words = create('input', 'input input-sm min-w-0 flex-1');
  const width = create('input', 'input input-sm w-24');
  width.inputMode = 'numeric';
  width.placeholder = 'Original';
  width.title = 'In pixels. Empty is the size of the file.';
  const element = create(
    'div',
    'border-base-content flex flex-wrap items-center gap-3 border-b-2 p-2',
    labelled('What the picture shows', words, 'min-w-60 flex-1'),
    labelled('Width', width),
  );
  element.role = 'group';
  element.ariaLabel = 'Picture';
  element.hidden = true;

  const show = (picture: Picture | undefined) => {
    shown = picture;
    element.hidden = picture === undefined;
    words.value = picture?.alt ?? '';
    width.value = picture?.width?.toString() ?? '';
  };
  const takes = (input: HTMLInputElement, change: (picture: Picture, text: string) => Picture) => {
    const take = () => {
      if (shown === undefined) return;
      const changed = change(shown, input.value.trim());
      if (writeSize(changed) === writeSize(shown)) show(shown);
      else onChange(changed);
    };
    // Only the editor uses it, so the form does not send it and Enter does not save.
    input.addEventListener('input', (event) => event.stopPropagation());
    input.addEventListener('change', (event) => {
      event.stopPropagation();
      take();
    });
    input.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== 'Escape') return;
      event.preventDefault();
      if (event.key === 'Enter') take();
      else show(shown);
      onLeave();
    });
  };
  takes(words, (picture, alt) => ({ ...picture, alt }));
  takes(width, (picture, text) => {
    if (text === '') return resized(picture, undefined);
    return /^[1-9]\d{0,3}$/.test(text) ? resized(picture, Number(text)) : picture;
  });
  if (choose !== undefined) {
    const replace = async () => {
      const picture = shown;
      const address = await choose();
      if (picture === undefined || address === undefined) return;
      // The new one can have another shape.
      onChange({ ...picture, address, height: undefined });
    };
    element.append(
      button('Replace', 'btn btn-outline border-base-content btn-sm', () => void replace()),
    );
  }
  return { element, show };
}

function labelled(text: string, input: HTMLInputElement, className = ''): HTMLLabelElement {
  const label = create('span', 'caps-label shrink-0', text);
  return create('label', `flex items-center gap-3 ${className}`, label, input);
}
