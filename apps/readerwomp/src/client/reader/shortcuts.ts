import type { PostList } from './post-list.ts';
import { part } from './page.ts';

const IS_OFF = 'readerwomp.shortcuts-off';

/** Where a key means something else already. */
const TYPING = 'input:not([type=checkbox]), textarea, select, audio, video, [contenteditable]';
const IN_FRONT = 'dialog[open], :popover-open';

/** The keys of FreshRSS and Google Reader. src/ui/shortcuts.ts lists them for the person. */
export function startShortcuts(list: PostList): void {
  const dialog = part<HTMLDialogElement>('#shortcuts');
  const open = part('[data-show-shortcuts]');
  const use = part<HTMLInputElement>('[data-use-shortcuts]');
  const showDialog = () => dialog.showModal();

  open.hidden = false;
  open.addEventListener('click', showDialog);
  // Someone who speaks to the computer can press keys by accident, so they can be turned off.
  use.checked = localStorage.getItem(IS_OFF) === null;
  use.addEventListener('change', () => {
    if (use.checked) localStorage.removeItem(IS_OFF);
    else localStorage.setItem(IS_OFF, '1');
  });

  /** These go on while the key is held down. */
  const moves: Record<string, () => void> = {
    j: () => void list.openNext(1),
    k: () => void list.openNext(-1),
    n: () => void list.goTo(1),
    p: () => void list.goTo(-1),
  };
  const actions: Record<string, () => void> = {
    o: () => list.toggle(),
    v: () => list.openOriginal(),
    m: () => list.toggleMark('read'),
    s: () => list.toggleMark('starred'),
    r: () => part<HTMLFormElement>('[data-refresh]').requestSubmit(),
    '?': showDialog,
    'shift+a': () => document.querySelector<HTMLFormElement>('[data-read-all]')?.requestSubmit(),
  };

  document.addEventListener('keydown', (event) => {
    const { key, target, repeat } = event;
    if (event.ctrlKey || event.altKey || event.metaKey || event.isComposing) return;
    if (!use.checked || document.querySelector(IN_FRONT)) return;
    if (target instanceof Element && target.closest(TYPING)) return;
    // Enter presses the button that has the focus. It is a shortcut only when nothing has it.
    if (key === 'Enter' && (target !== document.body || repeat)) return;
    const isShifted = event.shiftKey && key !== '?';
    const name = key === 'Enter' ? 'o' : `${isShifted ? 'shift+' : ''}${key.toLowerCase()}`;
    const act = moves[name] ?? (repeat ? undefined : actions[name]);
    if (act === undefined) return;
    event.preventDefault();
    act();
  });
}
