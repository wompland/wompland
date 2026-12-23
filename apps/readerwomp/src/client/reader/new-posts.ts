import { part, plural } from './page.ts';
import { countNewPosts } from './server.ts';

const ASK_EVERY_MS = 60_000;
/** Someone who just set ReaderWomp up waits for these. */
const ASK_FOR_FIRST_EVERY_MS = 5_000;

/** Offers to load the posts that came after the page did. The list itself stays as it is. */
export function watchForNewPosts(): void {
  const { list = '', until = '0' } = part('#posts').dataset;
  const offer = part('[data-new-posts]');
  let askedAt = Date.now();
  const ask = async () => {
    if (document.hidden || Date.now() - askedAt < ASK_EVERY_MS) return;
    askedAt = Date.now();
    // Nobody waits for this. The next time does as well.
    const count = await countNewPosts(list, until).catch(() => 0);
    if (count === 0) return;
    const text = `Show ${plural(count, 'new post')}`;
    if (offer.textContent !== text) offer.textContent = text;
    part('[data-message=new-posts]').hidden = false;
  };
  setInterval(() => void ask(), ASK_EVERY_MS / 4);
  document.addEventListener('visibilitychange', () => void ask());
}

/** Loads the page again when the first posts of all are there. Nobody is reading anything yet. */
export function watchForFirstPosts(): void {
  if (document.querySelector('[data-first-posts]') === null) return;
  const { until = '0' } = part('#posts').dataset;
  setInterval(() => {
    if (document.hidden) return;
    // Those of the last days are unread, and older ones show only among all posts.
    countNewPosts('view=all', until)
      .then((count) => count > 0 && location.reload())
      .catch(() => {});
  }, ASK_FOR_FIRST_EVERY_MS);
}
