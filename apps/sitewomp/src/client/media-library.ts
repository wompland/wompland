import type { ShownFile } from '../ui/media.ts';
import { all, button, create, find } from './dom.ts';

export type LibraryFile = ShownFile;

const LONGEST_SIDE = 2400;
const QUALITY = 0.85;
/** For a picture that is no photo, such as a screenshot. */
const LARGE_BYTES = 2 * 1024 * 1024;
/** What the server takes for one file, and with some room for all in one request. */
const MAX_BATCH_BYTES = 20 * 1024 * 1024;
const MAX_BATCH_FILES = 50;
/** What a browser can make smaller and send as it was. The others go as they are. */
const RESIZED = ['image/jpeg', 'image/png', 'image/webp'];

/** The pictures that this page sent, which are at hand before the build has them. */
const sent = new Map<string, string>();

export class MediaLibrary {
  readonly #path: string;
  readonly #address: string;
  readonly #site: string;

  constructor({ media, mediaAddress = '', address = '' }: DOMStringMap & { media: string }) {
    this.#path = media;
    this.#address = mediaAddress;
    this.#site = address;
  }

  /** Where the admin can show a picture that a page names. */
  sourceOf(address: string): string {
    const here = sent.get(address);
    if (here !== undefined) return here;
    if (this.#address !== '' && address.startsWith(this.#address)) {
      return `${this.#path}/files/${address.slice(this.#address.length)}`;
    }
    return URL.parse(address, this.#site)?.href ?? '';
  }

  async list(): Promise<LibraryFile[]> {
    return answer<LibraryFile[]>(await fetch(this.#path, { headers: JSON_ONLY }));
  }

  /** Sends files together where they fit, so that the site is built once for them. */
  async add(files: File[], say: (progress: string) => void): Promise<LibraryFile[]> {
    const ready: File[] = [];
    // One at a time, because a phone has little memory for photos.
    for (const file of files) {
      say(files.length === 1 ? 'Sending…' : `Preparing ${ready.length + 1} of ${files.length}…`);
      ready.push(await readyToSend(file));
    }
    say('Sending…');
    const added: LibraryFile[] = [];
    for (const batch of batchesOf(ready)) added.push(...(await this.#send(batch)));
    return added;
  }

  async #send(files: File[]): Promise<LibraryFile[]> {
    const form = new FormData();
    for (const file of files) form.append('file', file);
    const response = await fetch(this.#path, { method: 'POST', body: form, headers: JSON_ONLY });
    const added = await answer<LibraryFile[]>(response);
    added.forEach(({ address, preview }, index) => {
      const file = files[index];
      if (preview !== undefined && file) sent.set(address, URL.createObjectURL(file));
    });
    return added;
  }

  /** Lets the person take pictures of the site, or new ones. Empty when they changed their mind. */
  choose({ multiple = true } = {}): Promise<LibraryFile[]> {
    return new Promise((resolve) => {
      const status = create('p', 'text-small text-(--muted)', 'Getting the pictures…');
      status.role = 'status';
      const grid = create('ul', 'grid grid-cols-3 gap-3 sm:grid-cols-4');
      const input = create('input', 'file-input w-full');
      input.type = 'file';
      input.accept = 'image/*';
      input.multiple = multiple;
      input.ariaLabel = multiple ? 'Add new pictures' : 'Add a new picture';
      const title = create('h2', 'text-h3 font-bold', 'Choose a picture');
      title.id = 'choose-picture';
      const dialog = create('dialog', 'modal');
      dialog.setAttribute('aria-labelledby', title.id);
      let chosen: LibraryFile[] = [];
      const finish = (files: LibraryFile[]) => {
        chosen = files;
        dialog.close();
      };
      const box = create(
        'div',
        'modal-box border-base-content flex max-w-3xl flex-col gap-4 border-2',
        title,
        input,
        status,
        grid,
        button('Cancel', 'btn btn-outline border-base-content self-start', () => finish([])),
      );
      dialog.append(box);
      dialog.addEventListener('close', () => {
        dialog.remove();
        resolve(chosen);
      });
      input.addEventListener('change', () => {
        const files = [...(input.files ?? [])];
        input.disabled = true;
        const say = (progress: string) => (status.textContent = progress);
        this.add(files, say).then(finish, (error: Error) => {
          status.textContent = error.message;
          input.disabled = false;
        });
      });
      document.body.append(dialog);
      dialog.showModal();
      this.list().then(
        (files) => {
          const pictures = files.filter(({ preview }) => preview !== undefined);
          status.textContent = pictures.length === 0 ? 'There are no pictures yet.' : '';
          grid.append(
            ...pictures.map((file) =>
              create(
                'li',
                '',
                pictureButton(file, () => finish([file])),
              ),
            ),
          );
        },
        (error: Error) => {
          status.textContent = error.message;
        },
      );
    });
  }
}

const JSON_ONLY = { accept: 'application/json' };

function pictureButton({ preview = '', name }: LibraryFile, onClick: () => void) {
  const image = create('img', 'aspect-square w-full object-cover');
  image.src = preview;
  image.alt = name;
  image.loading = 'lazy';
  return button(image, 'block w-full cursor-pointer outline-offset-2 hover:opacity-80', onClick);
}

async function answer<T>(response: Response): Promise<T> {
  if (response.ok) return (await response.json()) as T;
  const { problem } = (await response.json().catch(() => ({}))) as { problem?: string };
  throw new Error(problem ?? 'It could not be sent. Try again.');
}

/** A phone makes photos of many megabytes that also say where they were taken. A page needs neither. */
async function readyToSend(file: File): Promise<File> {
  const isPhonePhoto = /\.hei[cf]$/i.test(file.name) || /^image\/hei[cf]$/.test(file.type);
  if (!isPhonePhoto && !RESIZED.includes(file.type)) return file;
  // Only Safari reads what an iPhone makes, and so only its visitors would see such a picture.
  const type = isPhonePhoto ? 'image/jpeg' : file.type;
  const picture = await createImageBitmap(file).catch(() => undefined);
  if (picture === undefined) {
    if (!isPhonePhoto) return file;
    throw new Error(`This browser cannot read ${file.name}. Save it as a JPEG first.`);
  }
  const scale = Math.min(1, LONGEST_SIDE / Math.max(picture.width, picture.height));
  // Making one again costs quality, which only a photo needs.
  if (type !== 'image/jpeg' && scale === 1 && file.size <= LARGE_BYTES) {
    picture.close();
    return file;
  }
  const canvas = create('canvas');
  canvas.width = Math.round(picture.width * scale);
  canvas.height = Math.round(picture.height * scale);
  canvas.getContext('2d')?.drawImage(picture, 0, 0, canvas.width, canvas.height);
  picture.close();
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, QUALITY));
  if (blob === null) return file;
  const name = isPhonePhoto ? file.name.replace(/\.hei[cf]$/i, '.jpg') : file.name;
  return new File([blob], name, { type: blob.type });
}

/** Files that fit in one request, in their order. */
function batchesOf(files: File[]): File[][] {
  const batches: File[][] = [];
  let size = Infinity;
  for (const file of files) {
    if (file.size > MAX_BATCH_BYTES) {
      throw new Error(`${file.name} is too large. A file can have 20 MB.`);
    }
    size += file.size;
    if (size > MAX_BATCH_BYTES || batches.at(-1)?.length === MAX_BATCH_FILES) {
      batches.push([]);
      size = file.size;
    }
    batches.at(-1)?.push(file);
  }
  return batches;
}

export function libraryOf(form: HTMLElement | null): MediaLibrary | undefined {
  const { media } = form?.dataset ?? {};
  return media === undefined ? undefined : new MediaLibrary({ ...form?.dataset, media });
}

/** The page with all the pictures. */
export function startMediaPage(): void {
  const form = find('[data-upload]') as HTMLFormElement | null;
  const input = form?.querySelector<HTMLInputElement>('input[type=file]');
  const status = find('[data-upload-status]');
  for (const copy of all('[data-copy]')) {
    copy.hidden = false;
    copy.addEventListener('click', () => {
      void navigator.clipboard.writeText(copy.dataset.copy ?? '').then(() => {
        copy.textContent = 'Copied';
        if (copy.nextElementSibling) copy.nextElementSibling.textContent = 'Copied';
      });
    });
  }
  const upload = form?.querySelector<HTMLButtonElement>('button[type=submit]');
  if (!form || !input || !status || !upload) return;
  status.textContent =
    'You can also drop files here. Photos get smaller, and lose the place where they were taken.';
  const send = async () => {
    upload.disabled = true;
    try {
      const library = new MediaLibrary({ media: form.action });
      await library.add([...(input.files ?? [])], (progress) => (status.textContent = progress));
      location.assign(form.action);
    } catch (error) {
      status.textContent = (error as Error).message;
      upload.disabled = false;
    }
  };
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    void send();
  });
  takeDropped(form, (files) => {
    if (upload.disabled) return;
    input.files = files;
    void send();
  });
}

/** Files that a person drags to the form are sent at once. */
function takeDropped(form: HTMLFormElement, take: (files: FileList) => void): void {
  const hasFiles = ({ dataTransfer }: DragEvent) => dataTransfer?.types.includes('Files') ?? false;
  form.addEventListener('dragover', (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    form.toggleAttribute('data-dropping', true);
  });
  form.addEventListener('dragleave', (event) => {
    if (!form.contains(event.relatedTarget as Node | null)) form.removeAttribute('data-dropping');
  });
  form.addEventListener('drop', (event) => {
    form.removeAttribute('data-dropping');
    const files = event.dataTransfer?.files;
    if (!files?.length) return;
    event.preventDefault();
    take(files);
  });
}
