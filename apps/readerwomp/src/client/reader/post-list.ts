import type { Mark, Outbox } from './outbox.ts';
import { announce, part, plural } from './page.ts';
import { Row } from './row.ts';
import { fetchMarkup, markupFrom, type PostState } from './server.ts';
import { countUnread } from './sidebar.ts';

/** Rows are added while the end of the list is still this far below the window. */
const LOAD_AHEAD = '1500px';
/** ReaderWomp takes no more in one request. Rows this far down wait for the next page load. */
const MOST_IDS = 1_500;

/** The rows of posts, one of which can be open. The address of the page says which. */
export class PostList {
  readonly #element = part('#posts');
  readonly #outbox: Outbox;
  /** What `/posts/<id>` answered, or will. */
  readonly #contents = new Map<number, Promise<string>>();
  /** Where the person is: the row they last opened or moved to. */
  #current: Row | undefined;
  #loading: Promise<void> | undefined;

  constructor(outbox: Outbox) {
    this.#outbox = outbox;
    // The page can be older than what waits to be sent.
    for (const mark of outbox.waiting()) this.#show(mark);
    this.#current = this.#open;
    this.#current?.element.scrollIntoView();
    // Closing and opening posts moves the list on purpose, and Back does both.
    history.scrollRestoration = 'manual';
    this.#listen();
    this.#watchTheEnd();
  }

  async openNext(direction: 1 | -1): Promise<void> {
    const row = await this.#next(direction);
    if (row === undefined) return;
    this.#openRow(row);
    row.toggle.focus({ preventScroll: true });
  }

  async goTo(direction: 1 | -1): Promise<void> {
    const row = await this.#next(direction);
    if (row === undefined) return;
    this.#current = row;
    row.toggle.focus({ preventScroll: true });
    row.element.scrollIntoView({ block: 'nearest' });
  }

  /** Opens the row where the person is, or closes it. */
  toggle(row = this.#current): void {
    if (row === undefined) return;
    if (row.isOpen) {
      this.#keepInPlace(row, () => row.setOpen(false));
      this.#address(undefined);
    } else {
      this.#openRow(row);
    }
    this.#current = row;
    // Safari does not give a clicked button the focus, and reading goes on from there.
    row.toggle.focus({ preventScroll: true });
  }

  openOriginal(): void {
    this.#current?.original?.click();
  }

  toggleMark(what: Mark['what']): void {
    const row = this.#current;
    if (row === undefined) return;
    const is = !row.is(what);
    this.#mark(row, what, is);
    if (what === 'read') announce(is ? 'Read' : 'Unread');
    else announce(is ? 'Starred' : 'Not starred');
  }

  /** The posts on the page, from the top. */
  get ids(): number[] {
    return this.#rows.slice(0, MOST_IDS).map(({ id }) => id);
  }

  /** Shows what was done to posts elsewhere. */
  showStates(states: PostState[]): void {
    for (const { id: post, isRead, isStarred } of states) {
      this.#show({ post, what: 'read', is: isRead });
      this.#show({ post, what: 'starred', is: isStarred });
    }
  }

  #listen(): void {
    this.#element.addEventListener('click', (event) => {
      const row = Row.around(event.target);
      const pressed = (event.target as Element).closest<HTMLElement>('button, a');
      if (row === undefined || pressed === null) return;
      const what = pressed.dataset.mark as Mark['what'] | undefined;
      if ('original' in pressed.dataset) this.#markRead(row);
      else if ('toggle' in pressed.dataset) this.toggle(row);
      else if (what !== undefined) this.#mark(row, what, !row.is(what));
      else return;
      if (pressed instanceof HTMLButtonElement) event.preventDefault();
    });
    // The middle button opens the original too.
    this.#element.addEventListener('auxclick', (event) => {
      const isOriginal = (event.target as Element).closest('a[data-original]') !== null;
      if (isOriginal && event.button === 1) this.#markRead(Row.around(event.target)!);
    });
    this.#element.addEventListener('focusin', (event) => {
      this.#current = Row.around(event.target) ?? this.#current;
    });
    addEventListener('popstate', () => this.#showAddress());
  }

  get #rows(): Row[] {
    return [...this.#element.querySelectorAll<HTMLElement>('[data-post]')].map((e) => new Row(e));
  }

  get #open(): Row | undefined {
    return Row.around(this.#element.querySelector('[data-open]'));
  }

  /** The first row in the window when the person is nowhere yet. */
  async #next(direction: 1 | -1): Promise<Row | undefined> {
    const rows = this.#rows;
    const id = this.#current?.id;
    if (id === undefined)
      return rows.find(({ element }) => element.getBoundingClientRect().top >= 0);
    const at = rows.findIndex((row) => row.id === id) + direction;
    if (at < rows.length || this.#moreLink === null) return rows[at];
    await this.#loadMore();
    return this.#rows[at];
  }

  #openRow(row: Row): void {
    this.#markRead(row);
    this.#replaceOpen(row);
    this.#address(row.id);
  }

  /** The row comes to the top of the window, so that as much of the post shows as can. */
  #replaceOpen(row: Row): void {
    this.#open?.setOpen(false);
    row.setOpen(true);
    this.#current = row;
    void this.#fill(row);
    row.element.scrollIntoView();
    void this.#next(1).then((next) => next && this.#contentOf(next.id).catch(() => undefined));
  }

  async #fill(row: Row): Promise<void> {
    const { content, id } = row;
    const isStillOpen = () => row.isOpen;
    content.ariaBusy = 'true';
    const note = document.createElement('p');
    note.className = 'post-note';
    note.textContent = 'Loading…';
    content.replaceChildren(note);
    try {
      const markup = await this.#contentOf(id);
      if (isStillOpen()) content.replaceChildren(markupFrom(markup));
    } catch {
      if (!isStillOpen()) return;
      note.textContent = 'ReaderWomp did not send this post. ';
      const again = document.createElement('button');
      again.className = 'btn btn-sm btn-outline';
      again.type = 'button';
      again.textContent = 'Try again';
      again.addEventListener('click', () => {
        row.toggle.focus({ preventScroll: true });
        void this.#fill(row);
      });
      note.append(again);
      announce('ReaderWomp did not send this post.');
    } finally {
      content.ariaBusy = null;
    }
  }

  #contentOf(id: number): Promise<string> {
    let content = this.#contents.get(id);
    if (content === undefined) {
      content = fetchMarkup(`/posts/${id}`);
      content.catch(() => this.#contents.delete(id));
      this.#contents.set(id, content);
    }
    return content;
  }

  #markRead(row: Row): void {
    if (!row.is('read')) this.#mark(row, 'read', true);
  }

  #mark(row: Row, what: Mark['what'], is: boolean): void {
    const mark = { post: row.id, what, is };
    this.#show(mark);
    this.#outbox.add(mark);
  }

  /** Changes what the page shows, and leaves the counts alone when it showed that already. */
  #show({ post, what, is }: Mark): void {
    const row = Row.withId(post);
    if (row === undefined || row.is(what) === is) return;
    row.set(what, is);
    if (what === 'read') countUnread(row.feedId, is);
  }

  /**
   * Back closes the open post. One entry in the history is enough for that, however many posts
   * the person opens after each other.
   */
  #address(openPost: number | undefined): void {
    const url = new URL(location.href);
    if (openPost === undefined) url.searchParams.delete('post');
    else url.searchParams.set('post', String(openPost));
    url.hash = '';
    if (openPost !== undefined && history.state !== 'post') history.pushState('post', '', url);
    else history.replaceState(history.state, '', url);
  }

  /** The person went back or forward to an address of this page. */
  #showAddress(): void {
    const id = Number(new URL(location.href).searchParams.get('post'));
    const open = this.#open;
    if (open?.id === id || (open === undefined && id === 0)) return;
    const row = Row.withId(id);
    if (row !== undefined) this.#replaceOpen(row);
    else if (open !== undefined) this.#keepInPlace(open, () => open.setOpen(false));
    (row ?? open)?.toggle.focus({ preventScroll: true });
  }

  /** What is above a row that closes stays above it, and the row stays under the pointer. */
  #keepInPlace(row: Row, change: () => void): void {
    const before = row.element.querySelector('.post-row')!.getBoundingClientRect().top;
    change();
    scrollBy({ top: row.element.getBoundingClientRect().top - before, behavior: 'instant' });
  }

  get #moreLink(): HTMLAnchorElement | null {
    return this.#element.querySelector('[data-more] a');
  }

  #watchTheEnd(): void {
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some(({ isIntersecting }) => isIntersecting)) void this.#loadMore();
      },
      { rootMargin: LOAD_AHEAD },
    );
    const watch = () => {
      observer.disconnect();
      const more = this.#moreLink;
      if (more !== null) observer.observe(more);
    };
    watch();
    new MutationObserver(watch).observe(this.#element, { childList: true });
  }

  #loadMore(): Promise<void> {
    this.#loading ??= this.#appendMore().finally(() => (this.#loading = undefined));
    return this.#loading;
  }

  /** When this fails the link stays, and leads to the same posts. */
  async #appendMore(): Promise<void> {
    const link = this.#moreLink;
    if (link === null) return;
    const markup = await fetchMarkup(`/posts${link.search}`).catch(() => undefined);
    if (markup === undefined) return;
    const more = markupFrom(markup);
    // A post whose date changed meanwhile can come a second time.
    for (const row of more.querySelectorAll('[data-post]')) {
      if (document.getElementById(row.id) !== null) row.remove();
    }
    const added = more.querySelectorAll('[data-post]').length;
    const last = [...this.#element.querySelectorAll<HTMLElement>('[data-day]')].at(-1);
    const first = more.querySelector<HTMLElement>('[data-day]');
    if (last !== undefined && first?.dataset.day === last.dataset.day) {
      last.querySelector('ul')!.append(...first!.querySelectorAll('[data-post]'));
      first!.remove();
    }
    link.closest('[data-more]')!.replaceWith(more);
    for (const mark of this.#outbox.waiting()) this.#show(mark);
    announce(`${plural(added, 'more post')} in the list`);
  }
}
