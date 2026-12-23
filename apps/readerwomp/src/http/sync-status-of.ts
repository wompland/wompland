import type { Store } from '../db/store.ts';
import { isHiddenFrom } from '../opml-lists.ts';
import type { PersonId } from '../person.ts';
import { subscriptionsOf } from '../subscriptions.ts';
import { isNewlyFollowed } from '../time.ts';
import type { SyncStatusProps } from '../ui/sync-status.ts';

/** What the pages say about the posts of someone who has a river. */
export function syncStatusOf(
  store: Store,
  person: PersonId,
  { riverWompUrl }: { riverWompUrl: string },
): SyncStatusProps {
  const { syncs, setups, posts } = store;
  const now = new Date();
  const state = syncs.state(person);
  const subscriptions = subscriptionsOf(store, person);
  const list = syncs.list(person);
  const isListHidden = list !== undefined && isHiddenFrom(riverWompUrl, list);
  const riverListError = syncs.river(person)?.error ?? null;
  const works = !state.opmlWomp && !state.riverWomp && !isListHidden && riverListError === null;
  const hasPosts =
    posts.ids(person, { view: 'all', scope: { kind: 'everything' }, limit: 1 }).length > 0;
  const isComing =
    state.finishedAt === undefined ||
    (subscriptions.feeds.length > 0 && isNewlyFollowed(setups.followedAt(person), now));
  return {
    state,
    subscriptions,
    isListHidden,
    riverListError,
    awaitsFirstPosts: works && isComing && !hasPosts,
    now,
  };
}
