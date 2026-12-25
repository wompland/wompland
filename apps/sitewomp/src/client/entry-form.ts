import { all, find } from './dom.ts';
import { libraryOf, type LibraryFile, type MediaLibrary } from './media-library.ts';

/** As src/content/post-kinds.ts has it. */
type Cite = Record<'url' | 'name' | 'author' | 'authorUrl' | 'site' | 'published' | 'text', string>;

export function startEntryForm(): void {
  const form = find('[data-entry]') as HTMLFormElement | null;
  if (form === null) return;
  const library = libraryOf(form);
  readCitedPages(form);
  openPictures(form);
  if (library !== undefined) offerPictures(form, library);
  completeTags(form);
  keepOnOneLine(form);
}

const inputNamed = (form: HTMLElement, name: string) =>
  form.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[name="${name}"]`);

/** A photo post is about its pictures. */
function openPictures(form: HTMLFormElement): void {
  const pictures = find('[data-photos]', form) as HTMLDetailsElement | null;
  const photo = form.querySelector<HTMLInputElement>('[name=kind][value=photo]');
  photo?.addEventListener('change', () => {
    if (pictures) pictures.open = true;
  });
}

/** Fills in what the page of an address says about itself. What the person typed stays. */
function readCitedPages(form: HTMLFormElement): void {
  const address = inputNamed(form, 'cite-url');
  const read = find('[data-cite-read]', form);
  const status = find('[data-cite-status]', form);
  const details = find('[data-cite-details]', form) as HTMLDetailsElement | null;
  const title = find('[data-cite-name]', form);
  if (!address || !read || !status || !details || !title) return;
  const parts = {
    name: 'cite-name',
    author: 'cite-author',
    authorUrl: 'cite-author-url',
    site: 'cite-site',
    published: 'cite-published',
    text: 'cite-text',
  };
  /** What a page said before, which another page replaces. */
  const filled = new Map<string, string>();
  let asked = '';
  const fill = async () => {
    const url = address.value.trim();
    if (url === '' || !URL.canParse(url)) return;
    asked = url;
    status.textContent = 'Reading the page…';
    try {
      const body = new URLSearchParams({ url });
      const response = await fetch(`${form.dataset.site}/cite`, { method: 'POST', body });
      const answer = (await response.json()) as Cite & { problem?: string };
      if (asked !== url) return;
      status.textContent = answer.problem ?? '';
      if (answer.problem !== undefined) {
        details.open = true;
        return;
      }
      for (const [part, name] of Object.entries(parts)) {
        const input = inputNamed(form, name);
        const isTyped = input !== null && input.value !== '' && input.value !== filled.get(name);
        if (input === null || isTyped) continue;
        input.value = answer[part as keyof Cite];
        filled.set(name, input.value);
      }
      title.textContent = inputNamed(form, 'cite-name')?.value ?? '';
    } catch {
      if (asked === url) status.textContent = 'The page could not be read. Try again.';
    }
  };
  read.hidden = false;
  read.addEventListener('click', () => void fill());
  address.addEventListener('change', () => void fill());
  // From the desk, or when it was only an address before.
  if (address.value !== '' && title.textContent === '') void fill();
}

/** A long title takes more lines on the page, and is one line in the file. */
function keepOnOneLine(form: HTMLFormElement): void {
  for (const input of form.querySelectorAll<HTMLTextAreaElement>('[data-one-line]')) {
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') event.preventDefault();
    });
  }
}

function offerPictures(form: HTMLFormElement, library: MediaLibrary): void {
  const show = (input: HTMLInputElement) => {
    const row = input.closest('[data-row]');
    const image = row?.querySelector<HTMLImageElement>(`[data-picture-of="${input.name}"]`);
    if (!image) return;
    image.hidden = input.value.trim() === '';
    if (!image.hidden) image.src = library.sourceOf(input.value.trim());
  };
  const showAll = () => {
    for (const image of all('[data-picture-of]', form)) {
      const input = image
        .closest('[data-row]')
        ?.querySelector<HTMLInputElement>(`[name="${image.dataset.pictureOf}"]`);
      if (input) show(input);
    }
  };
  showAll();
  form.addEventListener('input', (event) => {
    if (event.target instanceof HTMLInputElement) show(event.target);
  });
  for (const choose of all('[data-choose]', form)) {
    choose.hidden = false;
    choose.addEventListener('click', () => {
      void library.choose().then(([file]) => {
        const input = choose.closest('[data-row]')?.querySelector('input');
        if (!input || file === undefined) return;
        input.value = file.address;
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
    });
  }
  const add = find('[data-add-photos]', form);
  const rows = add?.closest('[data-photos]')?.querySelector<HTMLElement>('[data-rows]');
  if (!add || !rows) return;
  add.hidden = false;
  add.addEventListener('click', () => {
    void library.choose().then((files) => {
      addPhotos(rows, files);
      showAll();
      if (files.length > 0) rows.dispatchEvent(new Event('input', { bubbles: true }));
    });
  });
}

function addPhotos(rows: HTMLElement, files: LibraryFile[]): void {
  const addressIn = (row: Element) => row.querySelector<HTMLInputElement>('[name="photo-url"]');
  for (const { address } of files) {
    let row = [...rows.children].find((one) => addressIn(one)?.value === '');
    if (row === undefined) {
      row = rows.lastElementChild?.cloneNode(true) as Element;
      for (const input of row.querySelectorAll('input')) input.value = '';
      rows.append(row);
    }
    const input = addressIn(row);
    if (input) input.value = address;
  }
}

/** Offers the tags of other entries for the one that the person is typing. */
function completeTags(form: HTMLFormElement): void {
  for (const input of form.querySelectorAll<HTMLInputElement>('[data-tags][data-known]')) {
    const list = document.getElementById(input.dataset.known ?? '');
    if (!(list instanceof HTMLDataListElement)) continue;
    const known = [...list.options].map(({ value }) => value);
    const offer = () => {
      const before = /^(.*,)?\s*/.exec(input.value)?.[0] ?? '';
      const has = new Set(input.value.split(',').map((tag) => tag.trim()));
      const options = known
        .filter((tag) => !has.has(tag))
        .map((tag) => new Option('', before + tag));
      list.replaceChildren(...options);
    };
    input.setAttribute('list', list.id);
    input.addEventListener('input', offer);
    input.addEventListener('focus', offer);
  }
}
