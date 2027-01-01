import type { PageDetails } from '../page-details.ts';
import { suggestTags } from './tag-field.ts';

for (const input of document.querySelectorAll<HTMLInputElement>('[data-tags]')) suggestTags(input);
const form = document.querySelector<HTMLFormElement>('[data-pin-form]');
if (form !== null) helpWithPin(form);

/** Says when the address is saved already, and fills in what the page says of itself. */
function helpWithPin(form: HTMLFormElement): void {
  const url = find<HTMLInputElement>(form, '[name=url]');
  const title = find<HTMLInputElement>(form, '[name=title]');
  const description = find<HTMLTextAreaElement>(form, '[name=description]');
  const button = find<HTMLButtonElement>(form, '[data-read-page]');
  const status = find(form, '[data-read-status]');
  const knownPin = find(form, '[data-known-pin]');

  async function checkKnown(): Promise<void> {
    const asked = url.value;
    const pin = await ask<{ id: string; edit: string }>('/lookup/pin', asked);
    if (url.value !== asked) return;
    const isOther = pin.id !== undefined && pin.id !== form.dataset.pinForm;
    knownPin.replaceChildren(...(isOther ? [editLink(pin.edit ?? '')] : []));
  }

  /** Leaves what the person typed while the page was read. */
  async function readPage(): Promise<void> {
    const before = { url: url.value, title: title.value, description: description.value };
    status.textContent = 'Reading the page…';
    const page = await ask<PageDetails>('/lookup/page', before.url);
    if (url.value !== before.url) return;
    status.textContent = page.error ?? (page.title ? '' : 'The page has no title.');
    if (page.title && title.value === before.title) title.value = page.title;
    if (page.description && description.value === before.description) {
      description.value = page.description;
    }
  }

  const isAddress = () => url.value !== '' && url.validity.valid;
  const addressChanged = () => {
    if (!isAddress()) return;
    void checkKnown();
    if (title.value === '') void readPage();
  };
  button.hidden = false;
  button.addEventListener('click', () => {
    if (url.reportValidity()) void readPage();
  });
  // What was said is about the address before. An answer that is still to come is then left out too.
  url.addEventListener('input', () => {
    status.textContent = '';
    knownPin.replaceChildren();
  });
  url.addEventListener('change', addressChanged);
  if (form.dataset.pinForm === '') addressChanged();
}

/** What PinWomp says about an address, or else the error that kept it from that. */
async function ask<Answer extends object>(
  path: string,
  url: string,
): Promise<Partial<Answer> & { error?: string }> {
  try {
    const response = await fetch(`${path}?${new URLSearchParams({ url }).toString()}`);
    return (await response.json()) as Partial<Answer>;
  } catch {
    return { error: 'PinWomp could not be reached.' } as Partial<Answer> & { error: string };
  }
}

function editLink(address: string): HTMLElement {
  const link = document.createElement('a');
  link.className = 'link link-primary';
  link.href = address;
  link.textContent = 'You already saved this address. Edit that pin';
  return link;
}

function find<Found extends HTMLElement = HTMLElement>(form: HTMLElement, selector: string): Found {
  const found = form.querySelector<Found>(selector);
  if (found === null) throw new Error(`The form has no ${selector}`);
  return found;
}
