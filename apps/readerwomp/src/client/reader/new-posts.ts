import { part, plural } from './page.ts';
import { countNewPosts } from './server.ts';

const ASK_EVERY_MS = 60_000;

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
