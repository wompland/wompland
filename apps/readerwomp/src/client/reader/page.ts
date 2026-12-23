/** Finds what every reader page has, and says which part is missing when one is not there. */
export function part<Found extends HTMLElement>(selector: string): Found {
  const found = document.querySelector<Found>(selector);
  if (found === null) throw new Error(`The page has no ${selector}`);
  return found;
}

/** Tells someone with a screen reader what changed away from where they are. */
export function announce(text: string): void {
  part('[data-announcement]').textContent = text;
}

export function setCount(place: Element, change: (unread: number) => number): void {
  const count = place.querySelector<HTMLElement>('[data-count]')!;
  const unread = Math.max(0, change(Number(count.dataset.count)));
  count.dataset.count = String(unread);
  count.hidden = unread === 0;
  count.querySelector('[data-number]')!.textContent = unread.toLocaleString('en');
}

export const plural = (n: number, thing: string) =>
  `${n.toLocaleString('en')} ${thing}${n === 1 ? '' : 's'}`;
