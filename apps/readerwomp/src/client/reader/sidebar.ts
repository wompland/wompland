import { part, setCount } from './page.ts';

const OPEN_FOLDERS = 'readerwomp.open-folders';
const SCROLLED = 'readerwomp.sidebar-scrolled';

/** Shows the folders that the person left open, and the place they scrolled to. */
export function startSidebar(): void {
  const sidebar = part('#sidebar');
  const open = new Set(JSON.parse(localStorage.getItem(OPEN_FOLDERS) ?? '[]') as string[]);
  for (const folder of sidebar.querySelectorAll<HTMLElement>('[data-folder]')) {
    if (open.has(folder.dataset.folder!)) setOpen(folder, true);
  }
  sidebar.scrollTop = Number(sessionStorage.getItem(SCROLLED));
  sidebar.addEventListener('click', (event) => {
    const button = (event.target as Element).closest('.folder-toggle');
    const folder = button?.closest<HTMLElement>('[data-folder]');
    if (!button || !folder) return;
    const isOpen = button.ariaExpanded !== 'true';
    setOpen(folder, isOpen);
    if (isOpen) open.add(folder.dataset.folder!);
    else open.delete(folder.dataset.folder!);
    localStorage.setItem(OPEN_FOLDERS, JSON.stringify([...open]));
  });
  addEventListener('pagehide', () =>
    sessionStorage.setItem(SCROLLED, String(Math.round(sidebar.scrollTop))),
  );
}

function setOpen(folder: HTMLElement, isOpen: boolean): void {
  folder.querySelector('.folder-toggle')!.ariaExpanded = String(isOpen);
  folder.querySelector<HTMLElement>('ul')!.hidden = !isOpen;
}

/** A post of the feed was read, or is unread again. */
export function countUnread(feedId: string, isRead: boolean): void {
  const change = (unread: number) => unread + (isRead ? -1 : 1);
  const feeds = document.querySelectorAll(`#sidebar [data-feed="${feedId}"]`);
  // The starred posts of a feed that left the list count nowhere.
  if (feeds.length === 0) return;
  for (const feed of feeds) {
    setCount(feed.querySelector('[data-unread=feed]')!, change);
    const folder = feed.closest('[data-folder]')?.querySelector('[data-unread=folder]');
    if (folder) setCount(folder, change);
  }
  setCount(part('[data-unread=all]'), change);
  const shown = part('#posts').dataset.list ?? '';
  if (!shown.includes('view=starred')) setCount(part('[data-unread=shown]'), change);
}
