import { all, find } from './dom.ts';

const GUARDED = '[data-entry], [data-guarded]';

/** Keeps a person from leaving with changes that they did not save, and from sending them twice. */
export function guardForms(): void {
  // What a person wrote on the desk, or what could not be saved, is only on this page.
  let hasChanges = find('[data-unsaved]') !== null;
  let isLeaving = false;
  let isSaving = false;
  let pressed: HTMLElement | null = null;
  for (const form of document.querySelectorAll('form')) {
    const saves = form.matches(GUARDED);
    if (saves) {
      form.addEventListener('input', () => (hasChanges = true));
    }
    form.addEventListener('submit', (event) => {
      if (isLeaving) return event.preventDefault();
      if (event.defaultPrevented) return;
      isLeaving = true;
      isSaving = saves;
      const { submitter } = event;
      pressed = submitter;
      if (form.method === 'post' && submitter !== null) {
        submitter.ariaDisabled = 'true';
        if (saves) submitter.textContent = 'Saving…';
      }
    });
  }
  // A page that the browser keeps for the back button can be used again.
  addEventListener('pageshow', () => (isLeaving = false));
  addEventListener('beforeunload', (event) => {
    if (!hasChanges || (isLeaving && isSaving)) return;
    event.preventDefault();
    // The person can stay, and press the same button later.
    isLeaving = false;
    pressed?.removeAttribute('aria-disabled');
  });
}

/** Saves as other editors do. It does what the first button does, so that it never publishes a draft. */
export function saveWithKeys(): void {
  /** The one that the person changed last. A page can have two, and the focus can be outside both. */
  let changed: Element | null = null;
  document.addEventListener('input', ({ target }) => {
    changed = (target as Element).closest(GUARDED) ?? changed;
  });
  document.addEventListener('keydown', (event) => {
    const { key, metaKey, ctrlKey, shiftKey, altKey, repeat } = event;
    // Chrome sends one without a key when a person picks something that it filled in.
    if (key?.toLowerCase() !== 's' || !(metaKey || ctrlKey) || shiftKey || altKey) return;
    const focused = document.activeElement as HTMLElement | null;
    const form = focused?.closest(GUARDED) ?? changed ?? find(GUARDED);
    if (form === null) return;
    event.preventDefault();
    if (repeat || find('dialog[open]') !== null) return;
    // An input that takes its text when the person leaves it would lose what they just typed.
    focused?.blur();
    form.querySelector<HTMLButtonElement>('button[type=submit]')?.click();
  });
}

/** Lists of rows in a form, such as the links of a menu. */
export function startRows(): void {
  const showRemove = () => {
    for (const remove of all('[data-remove-row]')) remove.hidden = false;
  };
  showRemove();
  for (const add of all('[data-add-row]')) {
    add.hidden = false;
    add.addEventListener('click', () => {
      const rows = find('[data-rows]', add.parentElement ?? document);
      const row = rows?.lastElementChild?.cloneNode(true) as HTMLElement | undefined;
      if (!row) return;
      clear(row);
      rows?.append(row);
      row.querySelector('input')?.focus();
    });
  }
  document.addEventListener('click', (event) => {
    const remove = (event.target as Element).closest('[data-remove-row]');
    const row = remove?.closest<HTMLElement>('[data-row]');
    if (!row) return;
    const form = row.closest('form');
    // The last one is what the next one is made from.
    if (row.parentElement?.childElementCount === 1) clear(row);
    else row.remove();
    form?.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

function clear(row: HTMLElement): void {
  for (const input of row.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
    'input, textarea',
  )) {
    input.value = '';
  }
  for (const select of row.querySelectorAll('select')) select.selectedIndex = 0;
  for (const image of row.querySelectorAll('img')) image.hidden = true;
}

export function submitOnChoice(): void {
  for (const select of all('[data-submits]')) {
    select.addEventListener('change', () => select.closest('form')?.requestSubmit());
  }
}

/** On the desk, an address makes the buttons for posts about a page stand out. */
export function startComposer(): void {
  const form = find('[data-composer]');
  const text = form?.querySelector('textarea');
  if (!form || !text) return;
  const show = () => {
    form.toggleAttribute('data-has-address', /^\s*https?:\/\/\S+/.test(text.value));
  };
  text.addEventListener('input', show);
  show();
}
