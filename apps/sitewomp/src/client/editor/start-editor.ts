import { button, create, find, icon } from '../dom.ts';
import { libraryOf, type LibraryFile, type MediaLibrary } from '../media-library.ts';
import { visualWriter } from './visual-writer.ts';
import { pictureBar } from './picture-bar.ts';
import type { Command, Writer, WriterOptions } from './writer.ts';

type Mode = 'visual' | 'markdown';

/** The way to write that the person chose last in this browser. */
const CHOSEN_MODE = 'sitewomp-editor';

const TOOLS: [Command, string, string][] = [
  ['heading', 'Heading', 'M6 4v16 M18 4v16 M6 12h12'],
  ['bold', 'Bold', 'M7 4h6a4 4 0 0 1 0 8H7z M7 12h7a4 4 0 0 1 0 8H7z'],
  ['italic', 'Italic', 'M10 4h8 M6 20h8 M14 4l-4 16'],
  ['bullets', 'List', 'M9 6h11 M9 12h11 M9 18h11 M4 6h1 M4 12h1 M4 18h1'],
  ['numbers', 'Numbered list', 'M10 6h10 M10 12h10 M10 18h10 M4 4h1v5 M3 14h3l-3 5h3'],
  ['quote', 'Quote', 'M4 5v14 M9 8h11 M9 12h11 M9 16h7'],
  ['code', 'Code', 'M8 7l-5 5 5 5 M16 7l5 5-5 5'],
];
const LINK = 'M10 14l4-4 M8 11l-3 3a3.5 3.5 0 0 0 5 5l3-3 M16 13l3-3a3.5 3.5 0 0 0-5-5l-3 3';
const PICTURE = 'M3 5h18v14H3z M3 16l5-5 5 5 3-3 5 5 M15 9h2';
const TOOL = 'btn btn-ghost btn-sm btn-square';

/** Puts an editor in the place of the text field, which stays what the form sends. */
function startEditor(holder: HTMLElement): void {
  const field = holder.querySelector('textarea');
  if (field === null) return;
  const library = libraryOf(holder.closest('form'));
  const nonce = find('meta[name=style-nonce]')?.getAttribute('content') ?? '';
  const surface = create('div', 'min-h-80');
  const words = create('span', 'text-label tabular-nums text-(--muted)');
  let writer: Writer | undefined;
  const line = lineInput(() => writer?.focus());
  const picture = pictureBar({
    onChange: (changed) => writer?.changePicture(changed),
    onLeave: () => writer?.focus(),
  });

  const count = () => {
    const number = field.value.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu)?.length ?? 0;
    words.textContent = `${number} ${number === 1 ? 'word' : 'words'}`;
  };
  const addPictures = (files: LibraryFile[]) => {
    for (const { address } of files) writer?.addPicture({ address, alt: '' });
  };
  /** Changes the picture that is selected, or adds some where none is. */
  const choosePicture = async (from: MediaLibrary) => {
    if (writer?.selected().picture === undefined) return addPictures(await from.choose());
    const [file] = await from.choose({ multiple: false });
    // Its alt text can have changed when the chooser took the focus.
    const old = writer.selected().picture;
    if (file === undefined || old === undefined) return;
    // The new one can have another shape.
    writer.changePicture({ ...old, address: file.address, height: undefined });
  };
  const options: Omit<WriterOptions, 'markdown'> = {
    parent: surface,
    onChange: () => {
      field.value = writer?.markdown() ?? field.value;
      field.dispatchEvent(new Event('input', { bubbles: true }));
      count();
    },
    onSelect: () => {
      line.close();
      picture.show(writer?.selected().picture);
    },
    onFiles: (files) => {
      if (library === undefined) return line.say('This site does not say where its pictures go.');
      const say = (progress: string) => line.say(progress);
      library.add(files, say).then(
        (added) => {
          line.close();
          addPictures(added);
        },
        (error: Error) => line.say(error.message),
      );
    },
    sourceOf: (address) => library?.sourceOf(address) ?? address,
  };

  const tool = (label: string, path: string, onClick: () => void) => {
    const element = button(icon(path), TOOL, onClick);
    element.title = label;
    element.ariaLabel = label;
    // The words that are selected stay so.
    element.addEventListener('pointerdown', (event) => event.preventDefault());
    return element;
  };
  const askLink = () => {
    const current = writer?.selected().link;
    line.ask('Address of the link', current ?? '', (address) => {
      writer?.setLink(address === '' ? undefined : address);
    });
    line.focus();
  };
  const tools = TOOLS.map(([command, label, path]) =>
    tool(label, path, () => writer?.run(command)),
  );
  tools.push(tool('Link', LINK, askLink));
  if (library !== undefined) {
    tools.push(tool('Picture', PICTURE, () => void choosePicture(library)));
  }

  const modes = create('div', 'join ml-auto');
  let wanted: Mode | undefined;
  const show = async (mode: Mode) => {
    wanted = mode;
    // Most people never need the other one, and it is large.
    const plain =
      mode === 'markdown' ? await import('./markdown-writer.ts').catch(() => undefined) : undefined;
    // The person changed their mind while it was on its way.
    if (wanted !== mode) return;
    writer?.destroy();
    line.close();
    picture.show(undefined);
    const { value: markdown } = field;
    writer =
      plain === undefined
        ? visualWriter({ ...options, markdown })
        : plain.markdownWriter({ ...options, markdown, nonce });
    for (const one of modes.querySelectorAll('button')) {
      one.ariaPressed = String((one.dataset.mode === 'markdown') === (plain !== undefined));
    }
    if (mode === 'markdown' && plain === undefined) {
      line.say('The Markdown editor could not be loaded. Load the page again to try it once more.');
    }
  };
  const modeButton = (mode: Mode, label: string) => {
    const element = button(label, 'btn btn-sm join-item mode-choice', () => {
      localStorage.setItem(CHOSEN_MODE, mode);
      void show(mode).then(() => writer?.focus());
    });
    element.dataset.mode = mode;
    return element;
  };
  modes.role = 'group';
  modes.ariaLabel = 'How to write';
  modes.append(modeButton('visual', 'Visual'), modeButton('markdown', 'Markdown'));

  const toolbar = create(
    'div',
    'bg-base-200 border-base-content sticky top-0 z-10 flex flex-wrap items-center gap-1 border-b-2 p-1',
    ...tools,
    modes,
  );
  toolbar.role = 'toolbar';
  toolbar.ariaLabel = 'Text';
  const frame = create(
    'div',
    'editor-frame border-base-content border-2',
    toolbar,
    line.element,
    picture.element,
    surface,
  );
  field.hidden = true;
  find('#body-hint', holder)?.replaceWith(create('p', 'mt-1 text-right', words));
  holder.prepend(frame);
  count();
  const chosen = localStorage.getItem(CHOSEN_MODE) ?? holder.dataset.editor;
  void show(chosen === 'markdown' ? 'markdown' : 'visual');
}

/** One line below the toolbar, for what a link still needs. */
function lineInput(onCancel: () => void) {
  const label = create('span', 'caps-label shrink-0');
  const input = create('input', 'input input-sm min-w-0 flex-1');
  const element = create('label', 'border-base-content flex items-center gap-3 border-b-2 p-2');
  let use: ((text: string) => void) | undefined;
  const close = () => {
    element.hidden = true;
    use = undefined;
  };
  const finish = () => {
    const done = use;
    close();
    done?.(input.value.trim());
  };
  element.append(label, input);
  element.hidden = true;
  // Only the editor uses it, so the form does not send it and Enter does not save.
  input.addEventListener('input', (event) => event.stopPropagation());
  input.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== 'Escape') return;
    event.preventDefault();
    if (event.key === 'Enter') finish();
    else {
      close();
      onCancel();
    }
  });
  input.addEventListener('change', finish);
  return {
    element,
    close,
    focus: () => input.focus(),
    ask(question: string, text: string, onAnswer: (text: string) => void) {
      label.textContent = question;
      input.hidden = false;
      input.value = text;
      use = onAnswer;
      element.hidden = false;
    },
    say(message: string) {
      label.textContent = message;
      input.hidden = true;
      element.hidden = false;
    },
  };
}

for (const holder of document.querySelectorAll<HTMLElement>('[data-editor]')) startEditor(holder);
