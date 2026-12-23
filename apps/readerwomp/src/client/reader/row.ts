import type { Mark } from './outbox.ts';

const BUTTON_NAMES = {
  read: { on: 'unread', off: 'read' },
  starred: { on: 'unstar', off: 'star' },
};

/** One post in the list. What it shows is all there is to know about it. */
export class Row {
  readonly element: HTMLElement;

  constructor(element: HTMLElement) {
    this.element = element;
  }

  /** The row that `target` is in. */
  static around(target: EventTarget | null): Row | undefined {
    const element = target instanceof Element ? target.closest<HTMLElement>('[data-post]') : null;
    return element === null ? undefined : new Row(element);
  }

  static withId(id: number): Row | undefined {
    const element = document.getElementById(`post-${id}`);
    return element === null ? undefined : new Row(element);
  }

  get id(): number {
    return Number(this.element.dataset.post);
  }

  get feedId(): string {
    return this.element.dataset.feed!;
  }

  is(what: Mark['what']): boolean {
    return what in this.element.dataset;
  }

  set(what: Mark['what'], isOn: boolean): void {
    this.element.toggleAttribute(`data-${what}`, isOn);
    const button = this.element.querySelector<HTMLButtonElement>(`[data-mark=${what}]`)!;
    button.ariaPressed = String(isOn);
    button.name = BUTTON_NAMES[what][isOn ? 'on' : 'off'];
  }

  get isOpen(): boolean {
    return 'open' in this.element.dataset;
  }

  setOpen(isOpen: boolean): void {
    this.element.toggleAttribute('data-open', isOpen);
    this.toggle.ariaExpanded = String(isOpen);
    this.content.hidden = !isOpen;
    // Without its content, a closed post plays no sound.
    if (!isOpen) this.content.replaceChildren();
  }

  /** The button that is the title. */
  get toggle(): HTMLButtonElement {
    return this.element.querySelector<HTMLButtonElement>('[data-toggle]')!;
  }

  get content(): HTMLElement {
    return document.getElementById(this.toggle.getAttribute('aria-controls')!)!;
  }

  get original(): HTMLAnchorElement | null {
    return this.element.querySelector<HTMLAnchorElement>('a[data-original]');
  }
}
