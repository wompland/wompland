type Child = Node | string;

/** Makes an element. The pages allow no HTML from text, so everything that a script shows comes from here. */
export function create<Tag extends keyof HTMLElementTagNameMap>(
  tag: Tag,
  className = '',
  ...children: Child[]
): HTMLElementTagNameMap[Tag] {
  const element = document.createElement(tag);
  element.className = className;
  element.append(...children);
  return element;
}

export function button(label: Child, className: string, onClick: () => void): HTMLButtonElement {
  const element = create('button', className, label);
  element.type = 'button';
  element.addEventListener('click', onClick);
  return element;
}

export const all = (selector: string, within: ParentNode = document) => [
  ...within.querySelectorAll<HTMLElement>(selector),
];

export const find = (selector: string, within: ParentNode = document) =>
  within.querySelector<HTMLElement>(selector);

const SVG = 'http://www.w3.org/2000/svg';

/** Drawn as those of src/ui/icons.ts. */
export function icon(path: string): SVGElement {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', 'h-5 w-5 fill-none stroke-current stroke-2');
  svg.setAttribute('aria-hidden', 'true');
  const line = document.createElementNS(SVG, 'path');
  line.setAttribute('d', path);
  svg.append(line);
  return svg;
}
