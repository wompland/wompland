const MAX_SUGGESTIONS = 8;

/** Suggests known tags for the one being typed, as a combobox with a list below it. */
export function suggestTags(input: HTMLInputElement): void {
  const known = knownTags(input);
  const list = document.createElement('ul');
  list.id = `${input.id}-suggestions`;
  list.role = 'listbox';
  list.hidden = true;
  list.ariaLabel = 'Tags';
  list.className =
    'border-base-content bg-base-100 absolute top-full right-0 left-0 z-10 max-h-72 overflow-y-auto border-2 border-t-0';
  input.after(list);
  input.role = 'combobox';
  input.ariaAutoComplete = 'list';
  input.ariaExpanded = 'false';
  input.setAttribute('aria-controls', list.id);
  let active = -1;

  const close = () => show([]);

  function show(tags: string[]): void {
    list.replaceChildren(...tags.map(option));
    list.hidden = tags.length === 0;
    input.ariaExpanded = String(tags.length > 0);
    activate(-1);
  }

  function option(tag: string, index: number): HTMLElement {
    const item = document.createElement('li');
    item.id = `${list.id}-${index}`;
    item.role = 'option';
    item.ariaSelected = 'false';
    item.textContent = tag;
    item.className = 'cursor-pointer px-3 py-2 hover:bg-base-200 aria-selected:bg-base-300';
    // Before the click, so that the field keeps the focus.
    item.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      choose(tag);
    });
    return item;
  }

  function activate(index: number): void {
    active = index;
    [...list.children].forEach((item, at) => {
      item.ariaSelected = String(at === index);
      if (at === index) item.scrollIntoView({ block: 'nearest' });
    });
    if (index === -1) input.removeAttribute('aria-activedescendant');
    else input.setAttribute('aria-activedescendant', `${list.id}-${index}`);
  }

  function choose(tag: string): void {
    const { before, after } = tagAtCaret(input);
    const start = `${before}${before === '' ? '' : ' '}${tag}, `;
    input.value = start + after;
    input.setSelectionRange(start.length, start.length);
    close();
  }

  input.addEventListener('input', () => {
    const { typed } = tagAtCaret(input);
    const used = new Set(input.value.split(',').map((tag) => tag.trim().toLowerCase()));
    show(typed === '' ? [] : suggestions(known, typed, used));
  });
  input.addEventListener('blur', close);
  input.addEventListener('keydown', (event) => {
    if (list.hidden || event.isComposing) return;
    const last = list.children.length - 1;
    const chosen = list.children[active]?.textContent;
    if (event.key === 'ArrowDown') activate(active === last ? 0 : active + 1);
    else if (event.key === 'ArrowUp') activate(active <= 0 ? last : active - 1);
    else if (event.key === 'Escape') close();
    else if ((event.key === 'Enter' || event.key === 'Tab') && chosen) choose(chosen);
    else return;
    event.preventDefault();
  });
}

function knownTags({ dataset }: HTMLInputElement): string[] {
  const list = document.getElementById(dataset.tags ?? '');
  return list instanceof HTMLDataListElement ? [...list.options].map(({ value }) => value) : [];
}

/** The tag that the caret is in, with what comes before and after it. */
function tagAtCaret({ value, selectionStart }: HTMLInputElement) {
  const caret = selectionStart ?? value.length;
  const start = value.lastIndexOf(',', caret - 1) + 1;
  const comma = value.indexOf(',', caret);
  return {
    before: value.slice(0, start),
    typed: value.slice(start, caret).trim().toLowerCase(),
    after: comma === -1 ? '' : value.slice(comma + 1).trimStart(),
  };
}

/** Tags that start with what was typed come first. */
function suggestions(known: string[], typed: string, used: Set<string>): string[] {
  const matching = known.filter((tag) => tag.includes(typed) && !used.has(tag));
  const startsSo = (tag: string) => tag.startsWith(typed);
  return [...matching.filter(startsSo), ...matching.filter((tag) => !startsSo(tag))].slice(
    0,
    MAX_SUGGESTIONS,
  );
}
