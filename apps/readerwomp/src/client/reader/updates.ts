import type { Outbox } from './outbox.ts';
import { part, plural } from './page.ts';
import type { PostList } from './post-list.ts';
import { fetchUpdates } from './server.ts';
import { showUnread } from './sidebar.ts';

const ASK_EVERY_MS = 15_000;
/** Someone who just set ReaderWomp up waits for these. */
const ASK_FOR_FIRST_EVERY_MS = 5_000;

/**
 * Shows what happened since the page was loaded: posts read or starred in an app or another
 * window, and an offer to load new posts. No row comes or goes, also when its post is read by now.
 */
export function keepUpToDate(posts: PostList, outbox: Outbox): void {
  const { list = '', until: since = '0' } = part('#posts').dataset;
  let isAsking = false;
  const ask = async () => {
    if (document.hidden) return;
    // Another window can have closed before its marks were saved.
    if (outbox.waiting().length > 0) await outbox.send();
    if (isAsking || outbox.waiting().length > 0) return;
    isAsking = true;
    const { added } = outbox;
    // Nobody waits for this. The next time does as well.
    const updates = await fetchUpdates({ list, since, posts: posts.ids }).catch(() => undefined);
    isAsking = false;
    // What the person did meanwhile is newer than the answer.
    if (updates === undefined || outbox.added !== added) return;
    posts.showStates(updates.posts);
    showUnread(updates.unread);
    offerNewPosts(updates.newPosts);
  };
  setInterval(() => void ask(), ASK_EVERY_MS);
  document.addEventListener('visibilitychange', () => void ask());
  addEventListener('focus', () => void ask());
}

/** Loads the page again when the first posts of all are there. Nobody is reading anything yet. */
export function watchForFirstPosts(): void {
  if (document.querySelector('[data-first-posts]') === null) return;
  const { until: since = '0' } = part('#posts').dataset;
  setInterval(() => {
    if (document.hidden) return;
    // Those of the last days are unread, and older ones show only among all posts.
    fetchUpdates({ list: 'view=all', since, posts: [] })
      .then(({ newPosts }) => newPosts > 0 && location.reload())
      .catch(() => {});
  }, ASK_FOR_FIRST_EVERY_MS);
}

function offerNewPosts(count: number): void {
  part('[data-message=new-posts]').hidden = count === 0;
  const offer = part('[data-new-posts]');
  const text = `Show ${plural(count, 'new post')}`;
  // The same text again would be read out again.
  if (count > 0 && offer.textContent !== text) offer.textContent = text;
}
