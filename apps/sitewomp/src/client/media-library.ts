import { all, button, create, find } from './dom.ts';

/** As the server gives it, from src/ui/media.ts. */
export interface LibraryFile {
  address: string;
  preview?: string;
  name: string;
}

const LONGEST_SIDE = 2400;
const QUALITY = 0.85;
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

  /** Sends files together, so that the site is built once for all of them. */
  async add(files: File[]): Promise<LibraryFile[]> {
    const smaller = await Promise.all(files.map(smallerFile));
    const form = new FormData();
    for (const file of smaller) form.append('file', file);
    const response = await fetch(this.#path, { method: 'POST', body: form, headers: JSON_ONLY });
    const added = await answer<LibraryFile[]>(response);
    added.forEach(({ address, preview }, index) => {
      const file = smaller[index];
      if (preview !== undefined && file) sent.set(address, URL.createObjectURL(file));
    });
    return added;
  }

  /** Lets the person take pictures of the site, or new ones. Empty when they changed their mind. */
  choose(): Promise<LibraryFile[]> {
    return new Promise((resolve) => {
      const status = create('p', 'text-small text-(--muted)', 'Getting the pictures…');
      status.role = 'status';
      const grid = create('ul', 'grid grid-cols-3 gap-3 sm:grid-cols-4');
      const input = create('input', 'file-input w-full');
      input.type = 'file';
      input.accept = 'image/*';
      input.multiple = true;
      input.ariaLabel = 'Add new pictures';
      const dialog = create('dialog', 'modal');
      let chosen: LibraryFile[] = [];
      const finish = (files: LibraryFile[]) => {
        chosen = files;
        dialog.close();
      };
      const box = create(
        'div',
        'modal-box border-base-content flex max-w-3xl flex-col gap-4 border-2',
        create('h2', 'text-h3 font-bold', 'Choose a picture'),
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
        status.textContent = 'Sending…';
        this.add([...(input.files ?? [])]).then(finish, (error: Error) => {
          status.textContent = error.message;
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
async function smallerFile(file: File): Promise<File> {
  if (!RESIZED.includes(file.type)) return file;
  const picture = await createImageBitmap(file).catch(() => undefined);
  if (picture === undefined) return file;
  const scale = Math.min(1, LONGEST_SIDE / Math.max(picture.width, picture.height));
  const canvas = create('canvas');
  canvas.width = Math.round(picture.width * scale);
  canvas.height = Math.round(picture.height * scale);
  canvas.getContext('2d')?.drawImage(picture, 0, 0, canvas.width, canvas.height);
  picture.close();
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, file.type, QUALITY),
  );
  return blob === null ? file : new File([blob], file.name, { type: blob.type });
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
      });
    });
  }
  if (!form || !input || !status) return;
  const send = async () => {
    status.textContent = 'Sending…';
    try {
      await new MediaLibrary({ media: form.action }).add([...(input.files ?? [])]);
      location.reload();
    } catch (error) {
      status.textContent = (error as Error).message;
    }
  };
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    void send();
  });
}
